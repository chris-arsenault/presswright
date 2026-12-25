import React, { useState } from "react";
import { Check, CornerDownRight, GripVertical, Lock, Plus } from "lucide-react";
import { mediaUrl } from "../api";
import { useStudio } from "../store";
import { MediaImg } from "./ArtDeck";
import { SpreadLeaf } from "./CanvasStage";

export function StoryboardView({
  inventory,
  tiles,
}: {
  inventory: Record<string, { images: number; notes: number; issues: number }>;
  tiles: any[];
}) {
  const {
    book,
    draft,
    vol,
    view,
    batchSelected,
    openDoc,
    toggleBatch,
    clearBatch,
    setArrangement,
    patchDoc,
    setVol,
  } = useStudio();

  const [dragId, setDragId] = useState("");
  const [dropHint, setDropHint] = useState<{ target: string; mode: "reorder" | "embed"; partId?: string } | null>(null);
  const [expandedFlow, setExpandedFlow] = useState("");

  if (view === "Pages") {
    return (
      <div className="pages-grid scroll">
        {tiles.map((p: any, i: number) => (
          <div
            key={`${p.folio}-${i}`}
            className="page-tile"
            onClick={() => {
              const owner = Object.keys(p.owners || {})[0] || p.id;
              if (owner && book.docs[owner]) openDoc(owner);
            }}
          >
            <SpreadLeaf page={p} scale={0.65} />
            <small>
              p. {p.folio} · {p.generated || book.docs[Object.keys(p.owners || {})[0] || p.id]?.title || ""}
            </small>
          </div>
        ))}
      </div>
    );
  }

  const order: string[] = draft.orders[vol] || [];
  const volumes: string[] = draft.volumes || book.volumes || [];

  function reorder(movingIds: string[], beforeId: string | null, destVol = vol) {
    const set = new Set(movingIds);
    const nextOrders = draft.orders.map((list: string[]) => list.filter((x) => !set.has(x)));
    const dest = nextOrders[destVol];
    const at = beforeId ? dest.indexOf(beforeId) : dest.length;
    dest.splice(at < 0 ? dest.length : at, 0, ...movingIds);
    if (nextOrders.some((l: string[]) => !l.length)) return;
    setArrangement(nextOrders, volumes, "Reorder works");
    clearBatch();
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

  return (
    <div className="storyboard scroll">
      <div className="sb-bar">
        <div className="row">
          {volumes.map((name, i) => (
            <button
              key={i}
              className={vol === i ? "primary" : "outline"}
              onClick={() => setVol(i)}
            >
              {name} ({draft.orders[i]?.length || 0})
            </button>
          ))}
        </div>
        {batchSelected.length > 0 && (
          <div className="row">
            <span>{batchSelected.length} selected</span>
            <button className="outline" onClick={() => reorder(batchSelected, null)}>
              Move to end
            </button>
            <button className="outline" onClick={clearBatch}>
              Clear
            </button>
          </div>
        )}
      </div>

      {dropHint && (
        <div className="drag-banner">
          {dropHint.mode === "embed"
            ? `Embed "${book.docs[dragId]?.title}" inside "${book.docs[dropHint.target]?.title}" after passage ${dropHint.partId}`
            : `Reorder "${book.docs[dragId]?.title}" before "${book.docs[dropHint.target]?.title}" (local print sequence)`}
        </div>
      )}

      <div className="sb-cards">
        {order.map((k) => {
          const doc = book.docs[k];
          if (!doc) return null;
          const design = draft.design?.[k] || {};
          const stats = inventory[k];
          const isFlow = (design.structure || doc.structure) === "flow";
          const opener = design.image || doc.slots?.[0]?.asset || doc.art?.[0];
          const embeddedIn = design.insertAfter?.document;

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
                  onClick={() =>
                    patchDoc(k, { structure: isFlow ? "work" : "flow" }, "Toggle flow narrative")
                  }
                >
                  {isFlow ? "Flow narrative" : "Make flow"}
                </button>
                {isFlow && (
                  <button
                    className="ghost-sm"
                    onClick={() => setExpandedFlow(expandedFlow === k ? "" : k)}
                  >
                    <Plus /> Insertion points
                  </button>
                )}
                {order.indexOf(k) > 0 && (
                  <button className="ghost-sm" onClick={() => splitVolumeAt(k)}>
                    Split vol here
                  </button>
                )}
              </div>

              {isFlow && expandedFlow === k && (
                <div className="flow-slots">
                  <small>Drop a work onto a passage below to embed it inside this narrative:</small>
                  {doc.parts.slice(0, 14).map((pt: any, pi: number) => (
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
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
