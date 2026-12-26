import React, { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  CornerDownRight,
  GripVertical,
  Lock,
  Plus,
  Send,
} from "lucide-react";
import { mediaUrl, send } from "../api";
import { useStudio } from "../store";
import { MediaImg } from "./ArtDeck";
import { SpreadLeaf } from "./CanvasStage";

export function StoryboardView({
  inventory,
  tiles,
  totalPages = 0,
  tileOffset = 0,
  onTileOffset,
}: {
  inventory: Record<
    string,
    { images: number; notes: number; issues: number; firstFolio?: number; pages?: number }
  >;
  tiles: any[];
  totalPages?: number;
  tileOffset?: number;
  onTileOffset?: (offset: number) => void;
}) {
  const {
    book,
    committed,
    draft,
    vol,
    view,
    batchSelected,
    collapsedGroups,
    openDoc,
    toggleBatch,
    clearBatch,
    toggleGroup,
    mutateDraft,
    setArrangement,
    patchDoc,
    patchSettings,
    setVol,
    syncFromServer,
    setToast,
  } = useStudio();

  const [dragId, setDragId] = useState("");
  const [dropHint, setDropHint] = useState<{
    target: string;
    mode: "reorder" | "embed" | "embedBlocked" | "volume";
    partId?: string;
    destVol?: number;
  } | null>(null);
  const [expandedFlow, setExpandedFlow] = useState("");
  const [passageFilter, setPassageFilter] = useState("");
  const [embedWork, setEmbedWork] = useState("");
  const [embedPart, setEmbedPart] = useState("");
  const [highlightOwner, setHighlightOwner] = useState("");
  const [groupBySection, setGroupBySection] = useState(true);
  const [orderDiffOpen, setOrderDiffOpen] = useState(false);
  const [proposingOrder, setProposingOrder] = useState(false);

  const order: string[] = draft.orders[vol] || [];
  const volumes: string[] = draft.volumes || book.volumes || [];

  const orderDiffersFromSource = useMemo(() => {
    const srcOrders = book?.orders || [];
    return JSON.stringify(srcOrders) !== JSON.stringify(draft.orders || []);
  }, [book?.orders, draft.orders]);

  const orderDiffs = useMemo(() => {
    const srcOrders: string[][] = book?.orders || [];
    const curOrders: string[][] = draft.orders || [];
    const srcPos = new Map<string, { vol: number; idx: number }>();
    srcOrders.forEach((list, vi) => {
      list.forEach((id, idx) => srcPos.set(id, { vol: vi, idx }));
    });
    const curPos = new Map<string, { vol: number; idx: number }>();
    curOrders.forEach((list, vi) => {
      list.forEach((id, idx) => curPos.set(id, { vol: vi, idx }));
    });
    const diffs: Array<{ id: string; title: string; detail: string }> = [];
    for (const [id, cur] of curPos.entries()) {
      const src = srcPos.get(id);
      const title = book?.docs?.[id]?.title || id;
      if (!src) {
        diffs.push({ id, title, detail: `Added in Vol ${cur.vol + 1} #${cur.idx + 1}` });
      } else if (src.vol !== cur.vol) {
        diffs.push({
          id,
          title,
          detail: `Vol ${src.vol + 1} #${src.idx + 1} → Vol ${cur.vol + 1} #${cur.idx + 1}`,
        });
      } else if (src.idx !== cur.idx) {
        diffs.push({
          id,
          title,
          detail: `Vol ${cur.vol + 1}: #${src.idx + 1} → #${cur.idx + 1}`,
        });
      }
    }
    for (const [id, src] of srcPos.entries()) {
      if (!curPos.has(id)) {
        diffs.push({
          id,
          title: book?.docs?.[id]?.title || id,
          detail: `Removed from Vol ${src.vol + 1} #${src.idx + 1}`,
        });
      }
    }
    return diffs;
  }, [book?.orders, book?.docs, draft.orders]);

  function isFlowDoc(id: string): boolean {
    const design = draft.design?.[id];
    const doc = book.docs?.[id];
    return (design?.structure || doc?.structure) === "flow";
  }

  function findCrossVolumeDetachments(nextOrders: string[][]): string[] {
    const volOfDoc = new Map<string, number>();
    nextOrders.forEach((list, vi) => {
      for (const id of list) volOfDoc.set(id, vi);
    });
    const detached: string[] = [];
    for (const [id, design] of Object.entries<any>(draft.design || {})) {
      const parentId = design?.insertAfter?.document;
      if (!parentId) continue;
      const childVol = volOfDoc.get(id);
      const parentVol = volOfDoc.get(parentId);
      if (childVol === undefined || parentVol === undefined || childVol !== parentVol) {
        detached.push(id);
      }
    }
    return detached;
  }

  function reorder(movingIds: string[], beforeId: string | null, destVol = vol) {
    const set = new Set(movingIds);
    if (beforeId && set.has(beforeId)) return;
    const nextOrders = draft.orders.map((list: string[]) => list.filter((x) => !set.has(x)));
    const dest = nextOrders[destVol];
    if (!dest) return;
    const at = beforeId ? dest.indexOf(beforeId) : dest.length;
    dest.splice(at < 0 ? dest.length : at, 0, ...movingIds);
    if (nextOrders.some((l: string[]) => !l.length)) {
      setToast("Every volume must keep at least one work");
      return;
    }
    const label = destVol !== vol ? `Move to ${volumes[destVol]}` : "Reorder works";
    const detachedIds = findCrossVolumeDetachments(nextOrders);
    if (detachedIds.length > 0) {
      mutateDraft(
        (d) => {
          d.orders = nextOrders;
          d.volumes = volumes;
          d.design = d.design || {};
          for (const id of detachedIds) {
            if (d.design[id]) {
              delete d.design[id].insertAfter;
            }
          }
        },
        label,
      );
      setToast(
        `Moved to ${volumes[destVol]} and detached ${detachedIds.length} cross-volume embedded ${
          detachedIds.length === 1 ? "work" : "works"
        }`,
      );
    } else {
      setArrangement(nextOrders, volumes, label);
    }
    setOrderDiffOpen(false);
    clearBatch();
  }

  function moveStep(docId: string, delta: -1 | 1) {
    const idx = order.indexOf(docId);
    if (idx < 0) return;
    let swapIdx = idx + delta;
    if (groupBySection) {
      const group = book.docs?.[docId]?.group || "Works";
      const siblings = order.filter((id) => (book.docs?.[id]?.group || "Works") === group);
      const pos = siblings.indexOf(docId);
      const targetPos = pos + delta;
      if (pos < 0 || targetPos < 0 || targetPos >= siblings.length) return;
      swapIdx = order.indexOf(siblings[targetPos]);
    }
    if (swapIdx < 0 || swapIdx >= order.length || swapIdx === idx) return;
    const nextOrder = [...order];
    [nextOrder[idx], nextOrder[swapIdx]] = [nextOrder[swapIdx], nextOrder[idx]];
    const nextOrders = draft.orders.map((l: string[], i: number) => (i === vol ? nextOrder : l));
    setArrangement(nextOrders, volumes, `Move ${delta < 0 ? "earlier" : "later"}`);
    setOrderDiffOpen(false);
  }

  function toggleFlow(k: string) {
    const currentlyFlow = isFlowDoc(k);
    if (currentlyFlow) {
      const embeddedChildren = Object.entries<any>(draft.design || {})
        .filter(([, d]) => d?.insertAfter?.document === k)
        .map(([id]) => id);
      mutateDraft(
        (d) => {
          d.design = d.design || {};
          d.design[k] = { ...(d.design[k] || {}), structure: "work" };
          for (const childId of embeddedChildren) {
            if (d.design[childId]) {
              delete d.design[childId].insertAfter;
            }
          }
        },
        embeddedChildren.length
          ? `Convert flow to work (detach ${embeddedChildren.length})`
          : "Toggle flow narrative",
      );
      if (expandedFlow === k) setExpandedFlow("");
      if (embeddedChildren.length > 0) {
        setToast(
          `Detached ${embeddedChildren.length} embedded ${
            embeddedChildren.length === 1 ? "work" : "works"
          }`,
        );
      }
      return;
    }
    const wasEmbedded = !!draft.design?.[k]?.insertAfter;
    mutateDraft(
      (d) => {
        d.design = d.design || {};
        const nextDoc = { ...(d.design[k] || {}), structure: "flow" };
        delete nextDoc.insertAfter;
        d.design[k] = nextDoc;
      },
      "Toggle flow narrative",
    );
    if (wasEmbedded) {
      setToast("Detached from parent flow and enabled flow narrative");
    }
  }

  function embedAfter(childId: string, parentId: string, partId: string) {
    if (!childId || childId === parentId) return;
    if (!isFlowDoc(parentId)) {
      setToast("Only flow narratives can embed other works");
      return;
    }
    if (isFlowDoc(childId)) {
      setToast("Cannot embed a flow work inside another flow");
      return;
    }
    const childVol = draft.orders.findIndex((l: string[]) => l.includes(childId));
    const parentVol = draft.orders.findIndex((l: string[]) => l.includes(parentId));
    if (childVol < 0 || childVol !== parentVol) {
      setToast("Move the work into the same volume before embedding it in this flow");
      return;
    }
    const partExists = (book.docs?.[parentId]?.parts || []).some((p: any) => p.id === partId);
    if (!partExists) {
      setToast("Selected passage is not present in this flow");
      return;
    }
    patchDoc(childId, { insertAfter: { document: parentId, part: partId } }, "Embed work in flow");
  }

  function splitVolumeAt(docId: string) {
    const idx = order.indexOf(docId);
    if (idx <= 0) return;
    const nextOrders = [
      ...draft.orders.slice(0, vol),
      order.slice(0, idx),
      order.slice(idx),
      ...draft.orders.slice(vol + 1),
    ];
    const nextVolumes = [
      ...volumes.slice(0, vol + 1),
      `Volume ${volumes.length + 1}`,
      ...volumes.slice(vol + 1),
    ];
    const detachedIds = findCrossVolumeDetachments(nextOrders);
    if (detachedIds.length > 0) {
      mutateDraft(
        (d) => {
          d.orders = nextOrders;
          d.volumes = nextVolumes;
          d.design = d.design || {};
          for (const id of detachedIds) {
            if (d.design[id]) {
              delete d.design[id].insertAfter;
            }
          }
        },
        "Split volume",
      );
      setToast(
        `Split volume and detached ${detachedIds.length} cross-volume embedded ${
          detachedIds.length === 1 ? "work" : "works"
        }`,
      );
    } else {
      setArrangement(nextOrders, nextVolumes, "Split volume");
    }
    setOrderDiffOpen(false);
    setVol(vol + 1);
  }

  async function proposeOrderUpstream() {
    if (proposingOrder) return;
    setProposingOrder(true);
    try {
      const { branch } = useStudio.getState();
      const summary = draft.orders
        .map((list: string[], v: number) => `Vol ${v + 1}: ${list.join(", ")}`)
        .join(" | ");
      await send("propose_source", {
        expected: committed.revision,
        action: "sequence",
        body: `Proposed manuscript sequence: ${summary}`,
        target: { orders: draft.orders, volumes },
      });
      syncFromServer(await send("state", branch ? { alternative: branch } : {}));
      setOrderDiffOpen(false);
      setToast("Recorded upstream manuscript arrangement proposal");
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setProposingOrder(false);
    }
  }

  // ── INTERACTIVE VIRTUALIZED CONTACT SHEET ("Pages") ──────────────────────
  if (view === "Pages") {
    const blankCount = tiles.filter((p) => p.generated === "Blank").length;
    const illustratedCount = tiles.filter((p) =>
      p.ops?.some((o: any) => o.type === "image" && o.slot !== "background"),
    ).length;
    const density = tiles.length ? Math.round((100 * illustratedCount) / tiles.length) : 0;
    const pageEnd = Math.min(totalPages || tiles.length, tileOffset + tiles.length);

    return (
      <div className="storyboard scroll">
        <div className="sb-bar">
          <div className="row">
            <strong>
              Contact Sheet · {volumes[vol]} ({totalPages || tiles.length} pp)
            </strong>
            <small>
              {density}% illustrated · {blankCount} blanks in slice
            </small>
          </div>
          <div className="row">
            {onTileOffset && (totalPages || 0) > 48 && (
              <>
                <button
                  className="outline"
                  disabled={tileOffset <= 0}
                  onClick={() => onTileOffset(Math.max(0, tileOffset - 48))}
                >
                  <ChevronLeft /> Prev 48
                </button>
                <small>
                  p. {tileOffset + 1}–{pageEnd} / {totalPages}
                </small>
                <button
                  className="outline"
                  disabled={tileOffset + 48 >= (totalPages || 0)}
                  onClick={() => onTileOffset(tileOffset + 48)}
                >
                  Next 48 <ChevronRight />
                </button>
              </>
            )}
          </div>
        </div>

        {dragId && (
          <div className="drag-banner">
            {dropHint?.mode === "reorder" && dropHint.target
              ? `Reorder "${book.docs?.[dragId]?.title || dragId}" before "${
                  book.docs?.[dropHint.target]?.title || dropHint.target
                }" (local print sequence)`
              : `Dragging "${
                  book.docs?.[dragId]?.title || dragId
                }" — drop onto another page or work pill to reorder (local print sequence)`}
          </div>
        )}

        <div className="pages-grid">
          {tiles.map((p: any, i: number) => {
            const owners = Object.keys(p.owners || {});
            const primary = owners[0] || p.id || "";
            const isHighlighted = !!highlightOwner && owners.includes(highlightOwner);
            const isDropTarget =
              dropHint?.mode === "reorder" && !!primary && dropHint.target === primary;
            return (
              <div
                key={`${p.folio}-${i}`}
                className={`page-tile ${isHighlighted ? "tile-match" : ""}`}
                style={
                  isDropTarget ? { outline: "2px dashed #116c70", borderRadius: 6 } : undefined
                }
                draggable={!!primary && !!book.docs?.[primary]}
                onMouseEnter={() => primary && setHighlightOwner(primary)}
                onMouseLeave={() => setHighlightOwner("")}
                onDragStart={(e) => {
                  if (!primary || !book.docs?.[primary]) return;
                  e.dataTransfer.setData("text/plain", primary);
                  setDragId(primary);
                }}
                onDragEnd={() => {
                  setDragId("");
                  setDropHint(null);
                }}
                onDragOver={(e) => {
                  if (dragId && primary && dragId !== primary && book.docs?.[primary]) {
                    e.preventDefault();
                    if (dropHint?.target !== primary || dropHint?.mode !== "reorder") {
                      setDropHint({ target: primary, mode: "reorder" });
                    }
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragId && primary && dragId !== primary && book.docs?.[primary]) {
                    reorder([dragId], primary);
                  }
                  setDragId("");
                  setDropHint(null);
                }}
                onClick={() => {
                  if (primary && book.docs?.[primary]) {
                    const localIdx = p.owners?.[primary] ?? 0;
                    openDoc(primary, localIdx);
                  }
                }}
              >
                <SpreadLeaf page={p} scale={0.62} readonly />
                <small>
                  p. {p.folio} · {p.generated || book.docs?.[primary]?.title || ""}
                  {owners.length > 1 ? ` (+${owners.length - 1})` : ""}
                </small>
                {owners.length > 1 && (
                  <div className="row wrap-chips" style={{ gap: 4 }}>
                    {owners.map((ownerId) => {
                      const ownerDoc = book.docs?.[ownerId];
                      const isOwnerHighlighted = highlightOwner === ownerId;
                      const isOwnerDropTarget =
                        dropHint?.mode === "reorder" && dropHint.target === ownerId;
                      return (
                        <button
                          key={ownerId}
                          type="button"
                          className={`ghost-sm ${isOwnerHighlighted ? "active" : ""}`}
                          style={{
                            fontSize: 10.5,
                            padding: "2px 6px",
                            borderRadius: 99,
                            border: isOwnerDropTarget
                              ? "1px dashed #116c70"
                              : isOwnerHighlighted
                                ? "1px solid var(--red)"
                                : "1px solid var(--line)",
                            background: isOwnerHighlighted ? "#fdf5f2" : "#fff",
                            maxWidth: "100%",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                          title={`Open or drag "${ownerDoc?.title || ownerId}" (p. ${p.folio})`}
                          draggable={!!ownerDoc}
                          onMouseEnter={(e) => {
                            e.stopPropagation();
                            setHighlightOwner(ownerId);
                          }}
                          onMouseLeave={(e) => {
                            e.stopPropagation();
                            setHighlightOwner(primary);
                          }}
                          onFocus={() => setHighlightOwner(ownerId)}
                          onBlur={() => setHighlightOwner("")}
                          onDragStart={(e) => {
                            e.stopPropagation();
                            if (!ownerDoc) return;
                            e.dataTransfer.setData("text/plain", ownerId);
                            setDragId(ownerId);
                          }}
                          onDragEnd={(e) => {
                            e.stopPropagation();
                            setDragId("");
                            setDropHint(null);
                          }}
                          onDragOver={(e) => {
                            if (dragId && dragId !== ownerId && ownerDoc) {
                              e.preventDefault();
                              e.stopPropagation();
                              if (dropHint?.target !== ownerId || dropHint?.mode !== "reorder") {
                                setDropHint({ target: ownerId, mode: "reorder" });
                              }
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (dragId && dragId !== ownerId && ownerDoc) {
                              reorder([dragId], ownerId);
                            }
                            setDragId("");
                            setDropHint(null);
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (ownerDoc) {
                              const localIdx = p.owners?.[ownerId] ?? 0;
                              openDoc(ownerId, localIdx);
                            }
                          }}
                        >
                          {ownerDoc?.title || ownerId}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ── GROUPED CROSS-VOLUME STORYBOARD ──────────────────────────────────────
  const groupedSections: Array<[string, string[]]> = [];
  if (groupBySection) {
    const map = new Map<string, string[]>();
    for (const k of order) {
      const g = book.docs?.[k]?.group || "Works";
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(k);
    }
    groupedSections.push(...map.entries());
  } else {
    groupedSections.push([volumes[vol] || "All Works", order]);
  }

  const totalVolumeImages = order.reduce((s, k) => s + (inventory[k]?.images || 0), 0);
  const totalVolumeIssues = order.reduce((s, k) => s + (inventory[k]?.issues || 0), 0);

  return (
    <div className="storyboard scroll">
      <div className="sb-bar">
        <div className="row">
          {volumes.map((name, i) => (
            <button
              key={i}
              className={`${vol === i ? "primary" : "outline"} ${
                dropHint?.mode === "volume" && dropHint.destVol === i ? "drop-vol" : ""
              }`}
              onClick={() => setVol(i)}
              onDragOver={(e) => {
                if (dragId && i !== vol) {
                  e.preventDefault();
                  if (dropHint?.mode !== "volume" || dropHint.destVol !== i) {
                    setDropHint({ target: name, mode: "volume", destVol: i });
                  }
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragId && i !== vol) {
                  const moving = batchSelected.includes(dragId) ? batchSelected : [dragId];
                  reorder(moving, null, i);
                }
                setDragId("");
                setDropHint(null);
              }}
            >
              {name} ({draft.orders[i]?.length || 0})
            </button>
          ))}
          <button
            className={groupBySection ? "active" : "outline"}
            onClick={() => setGroupBySection(!groupBySection)}
          >
            Group by era/section
          </button>
        </div>

        <div className="row">
          <small>
            {totalPages} pp · {totalVolumeImages} art · {totalVolumeIssues} issues
          </small>
          {orderDiffersFromSource && (
            <div style={{ position: "relative" }}>
              <button
                type="button"
                className={orderDiffOpen ? "active" : "outline"}
                title="Preview order changes vs manuscript before proposing upstream sequence"
                onClick={() => setOrderDiffOpen((o) => !o)}
              >
                <Send /> Propose manuscript order
                {orderDiffs.length > 0 ? ` (${orderDiffs.length})` : ""}
              </button>
              {orderDiffOpen && (
                <div
                  className="inline-popover"
                  style={{
                    right: 0,
                    top: "calc(100% + 6px)",
                    width: 310,
                    maxWidth: "85vw",
                  }}
                >
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <strong>Order diff vs manuscript</strong>
                    <small>
                      {orderDiffs.length} {orderDiffs.length === 1 ? "work" : "works"} changed
                    </small>
                  </div>
                  {(book?.orders?.length || 0) !== (draft.orders?.length || 0) && (
                    <small>
                      Volumes: {book?.orders?.length || 0} → {draft.orders?.length || 0}
                    </small>
                  )}
                  <div
                    style={{
                      maxHeight: 170,
                      overflow: "auto",
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                    }}
                  >
                    {orderDiffs.length === 0 ? (
                      <small>Volume boundaries differ from manuscript order.</small>
                    ) : (
                      orderDiffs.map((d) => (
                        <div
                          key={d.id}
                          className="change-tag"
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            gap: 8,
                            marginTop: 0,
                          }}
                        >
                          <span
                            style={{
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {d.title}
                          </span>
                          <span style={{ flexShrink: 0, fontWeight: 600 }}>{d.detail}</span>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="row" style={{ justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className="outline"
                      onClick={() => setOrderDiffOpen(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={proposingOrder}
                      onClick={proposeOrderUpstream}
                    >
                      <Send /> {proposingOrder ? "Sending…" : "Send proposal"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          {batchSelected.length > 0 && (
            <>
              <span>{batchSelected.length} selected</span>
              {volumes.map((vName, vi) =>
                vi !== vol ? (
                  <button key={vi} className="outline" onClick={() => reorder(batchSelected, null, vi)}>
                    → {vName}
                  </button>
                ) : null,
              )}
              <button className="outline" onClick={() => reorder(batchSelected, null)}>
                Move to end
              </button>
              <button className="outline" onClick={clearBatch}>
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      {dropHint && (
        <div className="drag-banner">
          {dropHint.mode === "volume"
            ? `Move "${book.docs[dragId]?.title}" into ${dropHint.target} (cross-volume local print move)`
            : dropHint.mode === "embedBlocked"
              ? `Cannot embed flow "${book.docs[dragId]?.title}" inside another flow (nested flow embedding is not allowed)`
              : dropHint.mode === "embed"
                ? `Embed "${book.docs[dragId]?.title}" inside "${book.docs[dropHint.target]?.title}" after passage ${dropHint.partId} (reading-order insertion)`
                : `Reorder "${book.docs[dragId]?.title}" before "${book.docs[dropHint.target]?.title}" (local print sequence)`}
        </div>
      )}

      {groupedSections.map(([sectionName, sectionIds]) => {
        const closed = groupBySection && collapsedGroups.includes(`sb:${sectionName}`);
        const firstDoc = book.docs?.[sectionIds[0]];
        const secKey = firstDoc?.group_id || sectionName;
        const secStyle = draft.settings?.sectionStyles?.[secKey] || {};
        const isCombined = secStyle.start === "continuous";
        return (
          <div key={sectionName} className="sb-section">
            {groupBySection && (
              <div className="group-head sb-group-head">
                <button
                  className="ghost-sm"
                  style={{ flex: 1, justifyContent: "flex-start" }}
                  onClick={() => toggleGroup(`sb:${sectionName}`)}
                >
                  <h4>{sectionName}</h4>
                  <small style={{ marginLeft: 8 }}>{sectionIds.length} works</small>
                </button>
                {sectionIds.length > 1 && (
                  <button
                    type="button"
                    className={isCombined ? "primary" : "outline"}
                    title="Flow all works in this section continuously in print while keeping them separate in Yarnomancy"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isCombined) {
                        patchSettings(
                          { sectionStyles: { [secKey]: { start: null, sectionBreak: null, separation: null } } },
                          `Separate ${sectionName}`,
                        );
                        setToast(`Separated "${sectionName}" onto individual pages`);
                      } else {
                        patchSettings(
                          {
                            sectionStyles: {
                              [secKey]: {
                                start: "continuous",
                                sectionBreak: "ornament",
                                separation: 14,
                              },
                            },
                          },
                          `Combine ${sectionName}`,
                        );
                        setToast(`Combined "${sectionName}" continuously (Yarnomancy unchanged)`);
                      }
                    }}
                  >
                    {isCombined ? "Combined continuously ✓" : "Combine continuously"}
                  </button>
                )}
              </div>
            )}
            {!closed && (
              <div className="sb-cards">
                {sectionIds.map((k, idxInSection) => {
                  const doc = book.docs[k];
                  if (!doc) return null;
                  const design = draft.design?.[k] || {};
                  const stats = inventory[k];
                  const isFlow = isFlowDoc(k);
                  const opener = design.image || doc.slots?.[0]?.asset || doc.art?.[0];
                  const embeddedIn = design.insertAfter?.document;
                  const embeddedChildrenCount = Object.values<any>(draft.design || {}).filter(
                    (d) => d?.insertAfter?.document === k,
                  ).length;
                  const idxInVol = order.indexOf(k);
                  const canMoveEarlier = groupBySection ? idxInSection > 0 : idxInVol > 0;
                  const canMoveLater = groupBySection
                    ? idxInSection < sectionIds.length - 1
                    : idxInVol < order.length - 1;
                  const filteredParts = (doc.parts || []).filter(
                    (pt: any) =>
                      !passageFilter.trim() ||
                      pt.body.toLowerCase().includes(passageFilter.trim().toLowerCase()),
                  );
                  const embeddableWorks = isFlow
                    ? order.filter((id) => id !== k && !isFlowDoc(id) && !!book.docs?.[id])
                    : [];
                  const effectiveEmbedWork = embeddableWorks.includes(embedWork)
                    ? embedWork
                    : embeddableWorks[0] || "";
                  const effectiveEmbedPart = filteredParts.some((pt: any) => pt.id === embedPart)
                    ? embedPart
                    : filteredParts[0]?.id || "";

                  return (
                    <div
                      key={k}
                      className={`sb-card ${batchSelected.includes(k) ? "selected" : ""} ${
                        dropHint?.target === k && dropHint.mode === "reorder" ? "drop-before" : ""
                      }`}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/plain", k);
                        setDragId(k);
                      }}
                      onDragEnd={() => {
                        setDragId("");
                        setDropHint(null);
                      }}
                      onDragOver={(e) => {
                        if (dragId && dragId !== k) {
                          e.preventDefault();
                          if (dropHint?.target !== k || dropHint?.mode !== "reorder") {
                            setDropHint({ target: k, mode: "reorder" });
                          }
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (!dragId || dragId === k) return;
                        const moving = batchSelected.includes(dragId) ? batchSelected : [dragId];
                        reorder(moving, k);
                        setDragId("");
                        setDropHint(null);
                      }}
                    >
                      <div className="row">
                        <GripVertical className="grip" />
                        <button
                          className={`check-pill ${batchSelected.includes(k) ? "active" : ""}`}
                          onClick={() => toggleBatch(k)}
                          title="Select for batch move"
                        >
                          <Check />
                        </button>
                        <button className="sb-title" onClick={() => openDoc(k)}>
                          <strong>{doc.title}</strong>
                          <small>
                            {doc.group || doc.kind}
                            {stats?.firstFolio ? ` · p.${stats.firstFolio} (${stats.pages}pp)` : ""}
                            {stats ? ` · ${stats.images} art · ${stats.notes} notes` : ""}
                          </small>
                        </button>
                        {design.locked && <Lock className="lock-ic" />}
                        {stats?.issues ? <em className="warn-dot">{stats.issues}</em> : null}
                      </div>

                      {opener && (
                        <div className="sb-thumb" onClick={() => openDoc(k)}>
                          <MediaImg src={mediaUrl(opener)} />
                        </div>
                      )}

                      {embeddedIn && (
                        <div className="embed-badge">
                          <CornerDownRight /> Embedded in {book.docs[embeddedIn]?.title}
                          <button onClick={() => patchDoc(k, { insertAfter: null }, "Detach embedding")}>
                            ×
                          </button>
                        </div>
                      )}

                      <div className="row sb-actions">
                        <button
                          className="ghost-sm"
                          title={groupBySection ? "Move earlier in section" : "Move earlier"}
                          disabled={!canMoveEarlier}
                          onClick={() => moveStep(k, -1)}
                        >
                          <ArrowUp />
                        </button>
                        <button
                          className="ghost-sm"
                          title={groupBySection ? "Move later in section" : "Move later"}
                          disabled={!canMoveLater}
                          onClick={() => moveStep(k, 1)}
                        >
                          <ArrowDown />
                        </button>
                        {volumes.length > 1 && (
                          <button
                            className="ghost-sm"
                            title="Move to next volume"
                            onClick={() => reorder([k], null, (vol + 1) % volumes.length)}
                          >
                            <ArrowRightLeft /> Vol {((vol + 1) % volumes.length) + 1}
                          </button>
                        )}
                        <button
                          type="button"
                          className="ghost-sm"
                          title={
                            isFlow
                              ? embeddedChildrenCount > 0
                                ? `Convert to work (detaches ${embeddedChildrenCount} embedded ${
                                    embeddedChildrenCount === 1 ? "work" : "works"
                                  })`
                                : "Convert flow back to standard work"
                              : embeddedIn
                                ? "Convert to flow narrative (detaches from parent flow)"
                                : "Enable flow narrative structure"
                          }
                          onClick={() => toggleFlow(k)}
                        >
                          {isFlow ? "Flow" : "Make flow"}
                        </button>
                        {isFlow && (
                          <button
                            className="ghost-sm"
                            onClick={() => {
                              setExpandedFlow(expandedFlow === k ? "" : k);
                              setPassageFilter("");
                              setEmbedWork("");
                              setEmbedPart("");
                            }}
                          >
                            <Plus /> Insert ({doc.parts?.length || 0})
                          </button>
                        )}
                        {idxInVol > 0 && (
                          <button className="ghost-sm" onClick={() => splitVolumeAt(k)}>
                            Split vol
                          </button>
                        )}
                      </div>

                      {isFlow && expandedFlow === k && (
                        <div className="flow-slots">
                          <small>
                            Drag a work onto any passage below, or pick a work to embed after a passage (
                            {doc.parts?.length || 0} passages):
                          </small>
                          <div className="row" style={{ gap: 4, flexWrap: "wrap" }}>
                            <select
                              className="inline-input"
                              aria-label={`Select work to embed in ${doc.title}`}
                              style={{ flex: 1, minWidth: 110, fontSize: 11.5 }}
                              value={effectiveEmbedWork}
                              onChange={(e) => setEmbedWork(e.target.value)}
                              disabled={embeddableWorks.length === 0}
                            >
                              {embeddableWorks.length === 0 ? (
                                <option value="">No non-flow works in volume</option>
                              ) : (
                                embeddableWorks.map((wid) => (
                                  <option key={wid} value={wid}>
                                    {book.docs[wid]?.title || wid}
                                  </option>
                                ))
                              )}
                            </select>
                            <select
                              className="inline-input"
                              aria-label={`Select passage in ${doc.title}`}
                              style={{ width: 68, fontSize: 11.5 }}
                              value={effectiveEmbedPart}
                              onChange={(e) => setEmbedPart(e.target.value)}
                              disabled={filteredParts.length === 0}
                            >
                              {filteredParts.map((pt: any) => {
                                const pi = doc.parts.indexOf(pt);
                                return (
                                  <option key={pt.id} value={pt.id}>
                                    ¶{pi + 1}
                                  </option>
                                );
                              })}
                            </select>
                            <button
                              type="button"
                              className="ghost-sm"
                              disabled={!effectiveEmbedWork || !effectiveEmbedPart}
                              onClick={() => embedAfter(effectiveEmbedWork, k, effectiveEmbedPart)}
                            >
                              Embed
                            </button>
                          </div>
                          {(doc.parts?.length || 0) > 8 && (
                            <input
                              className="inline-input"
                              placeholder="Filter passages…"
                              value={passageFilter}
                              onChange={(e) => setPassageFilter(e.target.value)}
                            />
                          )}
                          <div className="flow-slots-scroll">
                            {filteredParts.map((pt: any) => {
                              const pi = doc.parts.indexOf(pt);
                              const embeddedHere = order.filter(
                                (id) =>
                                  draft.design?.[id]?.insertAfter?.document === k &&
                                  draft.design?.[id]?.insertAfter?.part === pt.id,
                              );
                              return (
                                <div
                                  key={pt.id}
                                  className={`flow-slot ${
                                    dropHint?.target === k &&
                                    dropHint.mode === "embed" &&
                                    dropHint.partId === pt.id
                                      ? "active"
                                      : ""
                                  }`}
                                  onDragOver={(e) => {
                                    if (dragId && dragId !== k) {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      const nextMode = isFlowDoc(dragId) ? "embedBlocked" : "embed";
                                      if (
                                        dropHint?.target !== k ||
                                        dropHint?.mode !== nextMode ||
                                        dropHint?.partId !== pt.id
                                      ) {
                                        setDropHint({
                                          target: k,
                                          mode: nextMode,
                                          partId: pt.id,
                                        });
                                      }
                                    }
                                  }}
                                  onDrop={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (dragId && dragId !== k) {
                                      embedAfter(dragId, k, pt.id);
                                    }
                                    setDragId("");
                                    setDropHint(null);
                                  }}
                                >
                                  <span>¶{pi + 1}</span>
                                  <div style={{ flex: 1, minWidth: 0 }}>
                                    <small>{pt.body.slice(0, 56)}…</small>
                                    {embeddedHere.length > 0 && (
                                      <span className="change-tag">
                                        Embedded:{" "}
                                        {embeddedHere
                                          .map((eid) => book.docs[eid]?.title || eid)
                                          .join(", ")}
                                      </span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    className="ghost-sm"
                                    disabled={!effectiveEmbedWork}
                                    title={
                                      effectiveEmbedWork
                                        ? `Embed "${
                                            book.docs[effectiveEmbedWork]?.title ||
                                            effectiveEmbedWork
                                          }" after ¶${pi + 1}`
                                        : "No non-flow works available to embed"
                                    }
                                    onClick={() => embedAfter(effectiveEmbedWork, k, pt.id)}
                                  >
                                    Embed
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
