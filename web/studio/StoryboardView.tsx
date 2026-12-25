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
    setArrangement,
    patchDoc,
    setVol,
    syncFromServer,
    setToast,
  } = useStudio();

  const [dragId, setDragId] = useState("");
  const [dropHint, setDropHint] = useState<{
    target: string;
    mode: "reorder" | "embed" | "volume";
    partId?: string;
    destVol?: number;
  } | null>(null);
  const [expandedFlow, setExpandedFlow] = useState("");
  const [passageFilter, setPassageFilter] = useState("");
  const [highlightOwner, setHighlightOwner] = useState("");
  const [groupBySection, setGroupBySection] = useState(true);

  const order: string[] = draft.orders[vol] || [];
  const volumes: string[] = draft.volumes || book.volumes || [];

  const orderDiffersFromSource = useMemo(() => {
    const srcOrders = book?.orders || [];
    return JSON.stringify(srcOrders) !== JSON.stringify(draft.orders || []);
  }, [book?.orders, draft.orders]);

  function reorder(movingIds: string[], beforeId: string | null, destVol = vol) {
    const set = new Set(movingIds);
    const nextOrders = draft.orders.map((list: string[]) => list.filter((x) => !set.has(x)));
    const dest = nextOrders[destVol];
    if (!dest) return;
    const at = beforeId ? dest.indexOf(beforeId) : dest.length;
    dest.splice(at < 0 ? dest.length : at, 0, ...movingIds);
    if (nextOrders.some((l: string[]) => !l.length)) {
      setToast("Every volume must keep at least one work");
      return;
    }
    setArrangement(nextOrders, volumes, destVol !== vol ? `Move to ${volumes[destVol]}` : "Reorder works");
    clearBatch();
  }

  function moveStep(docId: string, delta: -1 | 1) {
    const idx = order.indexOf(docId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= order.length) return;
    const nextOrder = [...order];
    [nextOrder[idx], nextOrder[nextIdx]] = [nextOrder[nextIdx], nextOrder[idx]];
    const nextOrders = draft.orders.map((l: string[], i: number) => (i === vol ? nextOrder : l));
    setArrangement(nextOrders, volumes, `Move ${delta < 0 ? "earlier" : "later"}`);
  }

  function embedAfter(childId: string, parentId: string, partId: string) {
    if (childId === parentId) return;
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
    setArrangement(nextOrders, nextVolumes, "Split volume");
    setVol(vol + 1);
  }

  async function proposeOrderUpstream() {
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
      setToast("Recorded upstream manuscript arrangement proposal");
    } catch (err: any) {
      setToast(err.message || String(err));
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

        <div className="pages-grid">
          {tiles.map((p: any, i: number) => {
            const owners = Object.keys(p.owners || {});
            const primary = owners[0] || p.id || "";
            const isHighlighted = !!highlightOwner && owners.includes(highlightOwner);
            return (
              <div
                key={`${p.folio}-${i}`}
                className={`page-tile ${isHighlighted ? "tile-match" : ""}`}
                draggable={!!primary && !!book.docs?.[primary]}
                onMouseEnter={() => primary && setHighlightOwner(primary)}
                onMouseLeave={() => setHighlightOwner("")}
                onDragStart={() => primary && setDragId(primary)}
                onDragEnd={() => {
                  setDragId("");
                  setDropHint(null);
                }}
                onDragOver={(e) => {
                  if (dragId && primary && dragId !== primary) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragId && primary && dragId !== primary) {
                    reorder([dragId], primary);
                  }
                  setDragId("");
                }}
                onClick={() => {
                  if (primary && book.docs?.[primary]) {
                    const localIdx = p.owners?.[primary] ?? 0;
                    openDoc(primary, localIdx);
                  }
                }}
              >
                <SpreadLeaf page={p} scale={0.62} />
                <small>
                  p. {p.folio} · {p.generated || book.docs?.[primary]?.title || ""}
                </small>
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
                  setDropHint({ target: name, mode: "volume", destVol: i });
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
            <button
              className="outline"
              title="Local print order differs from manuscript; propose upstream sequence"
              onClick={proposeOrderUpstream}
            >
              <Send /> Propose manuscript order
            </button>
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
            : dropHint.mode === "embed"
              ? `Embed "${book.docs[dragId]?.title}" inside "${book.docs[dropHint.target]?.title}" after passage ${dropHint.partId} (reading-order insertion)`
              : `Reorder "${book.docs[dragId]?.title}" before "${book.docs[dropHint.target]?.title}" (local print sequence)`}
        </div>
      )}

      {groupedSections.map(([sectionName, sectionIds]) => {
        const closed = groupBySection && collapsedGroups.includes(`sb:${sectionName}`);
        return (
          <div key={sectionName} className="sb-section">
            {groupBySection && (
              <button className="group-head sb-group-head" onClick={() => toggleGroup(`sb:${sectionName}`)}>
                <h4>{sectionName}</h4>
                <small>{sectionIds.length} works</small>
              </button>
            )}
            {!closed && (
              <div className="sb-cards">
                {sectionIds.map((k) => {
                  const doc = book.docs[k];
                  if (!doc) return null;
                  const design = draft.design?.[k] || {};
                  const stats = inventory[k];
                  const isFlow = (design.structure || doc.structure) === "flow";
                  const opener = design.image || doc.slots?.[0]?.asset || doc.art?.[0];
                  const embeddedIn = design.insertAfter?.document;
                  const idxInVol = order.indexOf(k);
                  const filteredParts = (doc.parts || []).filter(
                    (pt: any) =>
                      !passageFilter.trim() ||
                      pt.body.toLowerCase().includes(passageFilter.trim().toLowerCase()),
                  );

                  return (
                    <div
                      key={k}
                      className={`sb-card ${batchSelected.includes(k) ? "selected" : ""} ${
                        dropHint?.target === k && dropHint.mode === "reorder" ? "drop-before" : ""
                      }`}
                      draggable
                      onDragStart={() => setDragId(k)}
                      onDragEnd={() => {
                        setDragId("");
                        setDropHint(null);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragId && dragId !== k) setDropHint({ target: k, mode: "reorder" });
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
                          title="Move earlier"
                          disabled={idxInVol <= 0}
                          onClick={() => moveStep(k, -1)}
                        >
                          <ArrowUp />
                        </button>
                        <button
                          className="ghost-sm"
                          title="Move later"
                          disabled={idxInVol >= order.length - 1}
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
                          className="ghost-sm"
                          onClick={() =>
                            patchDoc(k, { structure: isFlow ? "work" : "flow" }, "Toggle flow narrative")
                          }
                        >
                          {isFlow ? "Flow" : "Make flow"}
                        </button>
                        {isFlow && (
                          <button
                            className="ghost-sm"
                            onClick={() => {
                              setExpandedFlow(expandedFlow === k ? "" : k);
                              setPassageFilter("");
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
                            Drop a work onto any passage below to embed it inside this narrative ({doc.parts.length} passages):
                          </small>
                          {doc.parts.length > 8 && (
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
                              return (
                                <div
                                  key={pt.id}
                                  className={`flow-slot ${
                                    dropHint?.target === k && dropHint.partId === pt.id ? "active" : ""
                                  }`}
                                  onDragOver={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (dragId && dragId !== k) {
                                      setDropHint({ target: k, mode: "embed", partId: pt.id });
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
                                  <small>{pt.body.slice(0, 56)}…</small>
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
