import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Crop,
  FlipHorizontal2,
  MessageSquarePlus,
  Pin,
  RotateCw,
  Scissors,
  Send,
  X,
} from "lucide-react";
import { advance, displayText, graphemes, paint, style } from "../engine";
import { hit } from "../geometry";
import { loadBitmap, send } from "../api";
import { useStudio } from "../store";

function stops(op: any) {
  const out = [{ at: op.start, x: op.x }];
  let at = op.start;
  let x = op.x;
  const chars = graphemes(op.text);
  if (op.run) {
    for (const g of op.run.glyphs) {
      at += String.fromCodePoint(...g.codePoints).length;
      x += g.advance;
      out.push({ at, x });
    }
  } else {
    for (const [i, c] of chars.entries()) {
      at += c.length;
      for (const [j, k] of Array.from(c).entries()) {
        x += advance(
          op.font,
          k,
          Array.from(c)[j + 1] || chars[i + 1] || "",
          op.size,
          op.tracking,
        );
      }
      out.push({ at, x });
    }
  }
  return out;
}

function locateText(book: any, p: any, o: any, x: number, u: number, v: number) {
  if (o?.start == null) return {};
  const closest = (ops: any[], px: number) =>
    ops.reduce((a, b) => (Math.abs(a.x - px) < Math.abs(b.x - px) ? a : b));
  const list = stops(o);
  const first = closest(list, x);
  const endOp = p.ops.find(
    (z: any) => z.owner === o.owner && z.start != null && hit(z, u, v),
  );
  const last = endOp ? closest(stops(endOp), u) : first;
  const src = book.docs[o.owner]?.parts.find((pt: any) => pt.id === o.part);
  if (!src) return {};
  const value = displayText(src.body);
  const letter = graphemes(value.slice(0, first.at)).length;
  const cluster = list[list.indexOf(first) + 1];
  const count = cluster ? graphemes(value.slice(first.at, cluster.at)).length : 1;
  if (!endOp || (first.at === last.at && o.part === endOp.part)) {
    return { caret: first.at, letter, count };
  }
  if (o.part !== endOp.part) {
    return {
      through: endOp.part,
      start: first.at,
      end: last.at,
      quote: value.slice(first.at),
      caret: first.at,
      letter,
      count,
    };
  }
  const start = Math.min(first.at, last.at);
  const end = Math.max(first.at, last.at);
  return {
    start,
    end,
    quote: value.slice(start, end),
    caret: first.at,
    letter,
    count,
  };
}

function findLayer(layers: any[] | undefined, id: string): any {
  for (const item of layers || []) {
    if (item.id === id) return item;
    const found = findLayer(item.children, id);
    if (found) return found;
  }
  return null;
}

function updateLayer(layers: any[], id: string, patch: any): any[] {
  return layers.map((item) => {
    if (item.id === id) return { ...item, ...patch };
    if (item.children) return { ...item, children: updateLayer(item.children, id, patch) };
    return item;
  });
}

type DragState =
  | { kind: "note"; box: any; startPt: [number, number] }
  | { kind: "noteResize"; box: any; startPt: [number, number] }
  | { kind: "crop"; op: any; startPt: [number, number]; startGrade: any }
  | { kind: "frameResize"; op: any; startPt: [number, number]; startH: number; startW: number }
  | { kind: "layerMove"; layerId: string; owner: string; startPt: [number, number]; ox: number; oy: number }
  | { kind: "layerResize"; layerId: string; owner: string; startPt: [number, number]; ow: number; oh: number }
  | { kind: "layerRotate"; layerId: string; owner: string; cx: number; cy: number }
  | { kind: "pin"; startPt: [number, number] };

export function SpreadLeaf({
  page,
  scale = 1.7,
}: {
  page: any;
  scale?: number;
}) {
  const {
    book,
    draft,
    docId,
    proofMode,
    target,
    cropMode,
    pinDraft,
    setTarget,
    setCropMode,
    setPinDraft,
    setRail,
    setPageIdx,
    setLayerPath,
    patchDoc,
    snapshotUndo,
    syncFromServer,
    recordAssetDimensions,
    setToast,
  } = useStudio();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const downPt = useRef<[number, number]>([0, 0]);
  const [livePin, setLivePin] = useState<number[] | null>(null);
  const [noteDropZone, setNoteDropZone] = useState<string>("");
  const [commentBody, setCommentBody] = useState("");
  const [copyfitOpen, setCopyfitOpen] = useState(false);
  const [copyfitText, setCopyfitText] = useState("");

  const ownerDoc = book?.docs?.[page.focus || page.id || docId];
  const effective = ownerDoc ? style(ownerDoc, draft) : { margin: 49, gutter: 0, grid: 0, columns: 1, channel: 14, bleed: 9 };

  useEffect(() => {
    let active = true;
    const buf = document.createElement("canvas");
    const ctrl = new AbortController();
    const bleedOpts =
      proofMode === "Bleed"
        ? { bleed: Number(effective.bleed ?? 9), cropMarks: !!draft?.settings?.cropMarks }
        : undefined;
    paint(
      buf,
      page,
      async (k: string) => {
        const bmp = await loadBitmap(k, ctrl.signal);
        if (bmp && bmp.width && bmp.height) {
          recordAssetDimensions(k, bmp.width, bmp.height);
        }
        return bmp;
      },
      scale,
      bleedOpts,
    ).then(() => {
      if (active && canvasRef.current) {
        const el = canvasRef.current;
        el.width = buf.width;
        el.height = buf.height;
        el.getContext("2d")?.drawImage(buf, 0, 0);
      }
    });
    return () => {
      ctrl.abort();
      active = false;
    };
  }, [page, scale, proofMode, effective.bleed, draft?.settings?.cropMarks, recordAssetDimensions]);

  const loss = draft?.settings?.bindingLoss ?? draft?.settings?.binding ?? 24;
  const reading = proofMode === "Reading";

  function normPt(e: React.PointerEvent): [number, number] {
    const r = e.currentTarget.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }

  function handlePointerDown(e: React.PointerEvent) {
    if (reading) return;
    const pt = normPt(e);
    downPt.current = pt;
    const px = pt[0] * page.w;
    const py = pt[1] * page.h;

    if (e.altKey) {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = { kind: "pin", startPt: pt };
      setLivePin([pt[0] * 100, pt[1] * 100, 0, 0]);
      return;
    }

    // Direct inline crop pan when cropMode is active on the selected image slot.
    if (cropMode && target?.slot) {
      const imgOp = page.ops.find(
        (o: any) => o.type === "image" && o.slot === target.slot && (!page.focus || o.owner === page.focus),
      );
      if (imgOp && hit(imgOp, px, py)) {
        e.currentTarget.setPointerCapture(e.pointerId);
        snapshotUndo();
        dragRef.current = {
          kind: "crop",
          op: imgOp,
          startPt: pt,
          startGrade: { ...(imgOp.grade || {}) },
        };
        return;
      }
    }

    // Drag a historian note directly on the spread.
    const noteBox = [...page.ops]
      .reverse()
      .find(
        (o: any) =>
          o.note &&
          o.type === "box" &&
          o.w > 2 &&
          hit(o, px, py) &&
          (!page.focus || o.owner === page.focus),
      );
    if (noteBox) {
      e.currentTarget.setPointerCapture(e.pointerId);
      snapshotUndo();
      dragRef.current = { kind: "note", box: noteBox, startPt: pt };
      return;
    }

    // Drag a container layer directly on the spread.
    const layerOp = [...page.ops]
      .reverse()
      .find((o: any) => o.layer && hit(o, px, py) && (!page.focus || o.owner === page.focus));
    if (layerOp) {
      const owner = layerOp.owner || docId;
      const found = findLayer(draft.design?.[owner]?.layers, layerOp.layer);
      if (found) {
        e.currentTarget.setPointerCapture(e.pointerId);
        snapshotUndo();
        dragRef.current = {
          kind: "layerMove",
          layerId: found.id,
          owner,
          startPt: pt,
          ox: found.x || 0,
          oy: found.y || 0,
        };
      }
    }
  }

  function handlePointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    if (!d) return;
    const pt = normPt(e);

    if (d.kind === "pin") {
      const [sx, sy] = d.startPt;
      setLivePin([
        Math.min(sx, pt[0]) * 100,
        Math.min(sy, pt[1]) * 100,
        Math.abs(pt[0] - sx) * 100,
        Math.abs(pt[1] - sy) * 100,
      ]);
      return;
    }

    if (d.kind === "layerRotate") {
      const px = pt[0] * page.w;
      const py = pt[1] * page.h;
      const angle = Math.round((Math.atan2(py - d.cy, px - d.cx) * 180) / Math.PI + 90);
      const layers = draft.design?.[d.owner]?.layers || [];
      patchDoc(
        d.owner,
        { layers: updateLayer(layers, d.layerId, { angle }) },
        "Rotate container",
        false,
      );
      return;
    }

    const dxPt = (pt[0] - d.startPt[0]) * page.w;
    const dyPt = (pt[1] - d.startPt[1]) * page.h;
    if (Math.hypot(dxPt, dyPt) < 2) return;

    if (d.kind === "crop") {
      const zoom = d.startGrade.zoom || 1;
      const sensitivity = 1 / Math.max(0.5, zoom);
      const nx = Math.max(0, Math.min(1, (d.startGrade.x ?? 0.5) - (dxPt / d.op.w) * sensitivity));
      const ny = Math.max(0, Math.min(1, (d.startGrade.y ?? 0.5) - (dyPt / d.op.h) * sensitivity));
      const asset = d.op.candidate || d.op.asset;
      patchDoc(
        d.op.owner || docId,
        { slotFrames: { [d.op.slot]: { [asset]: { x: Number(nx.toFixed(3)), y: Number(ny.toFixed(3)) } } } },
        "Pan crop",
        false,
      );
      return;
    }

    if (d.kind === "note") {
      const bx = Math.round(Math.max(0, Math.min(page.w - d.box.w, d.box.x + dxPt)));
      const by = Math.round(Math.max(0, Math.min(page.h - d.box.h, d.box.y + dyPt)));
      const owner = d.box.owner || docId;
      // Snap to overlay when dropped over an image frame, margin when near outer edge, else free.
      const overImage = page.ops.some(
        (o: any) =>
          o.type === "image" &&
          o.slot !== "background" &&
          bx + d.box.w * 0.5 >= o.x &&
          bx + d.box.w * 0.5 <= o.x + o.w &&
          by + d.box.h * 0.5 >= o.y &&
          by + d.box.h * 0.5 <= o.y + o.h,
      );
      const verso = (page.folio || 1) % 2 === 0;
      const nearOuterMargin = verso
        ? bx < effective.margin + 32
        : bx + d.box.w > page.w - effective.margin - 32;
      if (overImage && !e.shiftKey) {
        setNoteDropZone("overlay");
        patchDoc(owner, { notes: { [d.box.note]: { mode: "overlay" } } }, "Place note as overlay", false);
      } else if (nearOuterMargin && !e.shiftKey) {
        setNoteDropZone("margin");
        patchDoc(owner, { notes: { [d.box.note]: { mode: "margin" } } }, "Place note in margin", false);
      } else {
        setNoteDropZone("free");
        patchDoc(
          owner,
          {
            notes: {
              [d.box.note]: {
                mode: "free",
                x: bx,
                y: by,
                width: Math.round(d.box.w),
                exclude: true,
                leader: true,
              },
            },
          },
          "Move note",
          false,
        );
      }
      return;
    }

    if (d.kind === "noteResize") {
      const nw = Math.round(Math.max(80, Math.min(page.w - 40, d.box.w + dxPt)));
      patchDoc(
        d.box.owner || docId,
        { notes: { [d.box.note]: { width: nw } } },
        "Resize note",
        false,
      );
      return;
    }

    if (d.kind === "frameResize") {
      const nh = Math.round(Math.max(60, Math.min(page.h * 0.65, d.startH + dyPt)));
      const owner = d.op.owner || docId;
      if (d.op.slot === "lead") {
        patchDoc(owner, { height: nh }, "Resize lead image", false);
      } else {
        patchDoc(owner, { placements: { [d.op.slot]: { height: nh } } }, "Resize image", false);
      }
      return;
    }

    if (d.kind === "layerMove") {
      const layers = draft.design?.[d.owner]?.layers || [];
      patchDoc(
        d.owner,
        { layers: updateLayer(layers, d.layerId, { x: Math.round(d.ox + dxPt), y: Math.round(d.oy + dyPt) }) },
        "Move container",
        false,
      );
      return;
    }

    if (d.kind === "layerResize") {
      const layers = draft.design?.[d.owner]?.layers || [];
      patchDoc(
        d.owner,
        {
          layers: updateLayer(layers, d.layerId, {
            w: Math.round(Math.max(24, d.ow + dxPt)),
            h: Math.round(Math.max(20, d.oh + dyPt)),
          }),
        },
        "Resize container",
        false,
      );
    }
  }

  function handlePointerUp(e: React.PointerEvent) {
    if (reading) return;
    setNoteDropZone("");
    const pt = normPt(e);
    const d = dragRef.current;
    dragRef.current = null;

    if (d?.kind === "pin") {
      const [sx, sy] = d.startPt;
      const region = [
        Math.min(sx, pt[0]) * 100,
        Math.min(sy, pt[1]) * 100,
        Math.abs(pt[0] - sx) * 100,
        Math.abs(pt[1] - sy) * 100,
      ];
      setLivePin(null);
      if (region[2] > 1.5 && region[3] > 1.5) {
        const owner = page.focus || page.id || docId;
        setPinDraft({ page: page.owners?.[owner] ?? page.index, region, owner });
      }
      return;
    }

    const moved = Math.hypot((pt[0] - downPt.current[0]) * page.w, (pt[1] - downPt.current[1]) * page.h);
    if (d && moved >= 2) return;

    const x = downPt.current[0] * page.w;
    const y = downPt.current[1] * page.h;
    const hitOp = [...page.ops]
      .reverse()
      .find(
        (o: any) =>
          (o.part || o.asset || o.note || o.layer || o.destination) &&
          hit(o, x, y) &&
          (!page.focus || !o.owner || o.owner === page.focus),
      );

    if (!hitOp) {
      setTarget(null);
      setLayerPath([]);
      setCropMode(false);
      return;
    }

    if (typeof hitOp.destination === "number" && hitOp.destination > 0 && !hitOp.owner) {
      useStudio.setState({ context: true });
      setPageIdx(Math.max(0, hitOp.destination - 1));
      setToast(`Jumped to page ${hitOp.destination}`);
      return;
    }

    const owner = hitOp.owner || page.id || docId;
    const nextTarget = {
      owner,
      page: page.owners?.[owner] ?? page.index,
      part: hitOp.destinationPart || hitOp.part,
      note: hitOp.destinationPart ? undefined : hitOp.note,
      slot: hitOp.slot,
      asset: hitOp.candidate || hitOp.asset,
      layer: hitOp.layer,
      quote: hitOp.text,
      start: hitOp.start,
      end: hitOp.end,
      ...locateText(book, page, hitOp, x, pt[0] * page.w, pt[1] * page.h),
    };
    setTarget(nextTarget);
    if (hitOp.layer) {
      setLayerPath([hitOp.layer]);
      setRail("Design");
    } else if (hitOp.asset) {
      setRail("Art");
    } else if (hitOp.note || hitOp.part) {
      setRail("Design");
    }
  }

  function handleDoubleClick(e: React.MouseEvent) {
    if (reading) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * page.w;
    const py = ((e.clientY - r.top) / r.height) * page.h;
    const imgOp = [...page.ops]
      .reverse()
      .find((o: any) => o.type === "image" && o.slot !== "background" && hit(o, px, py));
    if (imgOp) {
      const owner = imgOp.owner || docId;
      setTarget({
        owner,
        page: page.owners?.[owner] ?? page.index,
        slot: imgOp.slot,
        asset: imgOp.candidate || imgOp.asset,
      });
      setCropMode(true);
      setRail("Art");
    }
  }

  function handleWheel(e: React.WheelEvent) {
    if (!cropMode || !target?.slot) return;
    e.preventDefault();
    const imgOp = page.ops.find((o: any) => o.type === "image" && o.slot === target.slot);
    if (!imgOp) return;
    const cur = imgOp.grade?.zoom || 1;
    const next = Number(Math.max(1, Math.min(6, cur - e.deltaY * 0.002)).toFixed(2));
    const asset = imgOp.candidate || imgOp.asset;
    patchDoc(
      imgOp.owner || docId,
      { slotFrames: { [imgOp.slot]: { [asset]: { zoom: next } } } },
      "Zoom crop",
      false,
    );
  }

  const selectedImg =
    !reading && target?.slot
      ? page.ops.find(
          (o: any) => o.type === "image" && o.slot === target.slot && o.owner === target.owner,
        )
      : null;

  const selectedNote =
    !reading && target?.note
      ? page.ops.find(
          (o: any) => o.note === target.note && o.type === "box" && o.w > 2 && o.owner === target.owner,
        )
      : null;

  const selectedLayerOp =
    !reading && target?.layer
      ? page.ops.find((o: any) => o.layer === target.layer && o.owner === target.owner)
      : null;

  const selectedTextOps =
    !reading && target?.part && !target.note && !target.slot
      ? page.ops.filter(
          (o: any) => o.type === "text" && o.part === target.part && o.owner === target.owner,
        )
      : [];

  const firstTextOp = selectedTextOps[0];
  const partStyle = target?.part ? draft.design?.[target.owner]?.parts?.[target.part] || {} : {};
  const sourcePart = target?.part
    ? book?.docs?.[target.owner]?.parts?.find((pt: any) => pt.id === target.part)
    : null;

  async function submitInlineComment() {
    if (!pinDraft || !commentBody.trim()) return;
    try {
      const { branch } = useStudio.getState();
      await send("comment_on_layout", {
        id: pinDraft.owner,
        body: commentBody.trim(),
        target: {
          page: pinDraft.page,
          region: pinDraft.region,
          ...(pinDraft.part ? { part: pinDraft.part } : {}),
          ...(pinDraft.quote ? { quote: pinDraft.quote } : {}),
        },
      });
      const fresh = await send("state", branch ? { alternative: branch } : {});
      syncFromServer(fresh);
      setCommentBody("");
      setPinDraft(null);
      setRail("Review");
      setToast("Comment pinned");
    } catch (err: any) {
      setToast(err.message || String(err));
    }
  }

  async function submitCopyfit() {
    if (!sourcePart || !copyfitText.trim()) return;
    try {
      const { committed, branch } = useStudio.getState();
      await send("stage_copyfit", {
        expected: committed.revision,
        id: target.owner,
        part: sourcePart.id,
        body: copyfitText,
      });
      const fresh = await send("state", branch ? { alternative: branch } : {});
      syncFromServer(fresh);
      setCopyfitOpen(false);
      setToast("Copy-fit proposal staged");
    } catch (err: any) {
      setToast(err.message || String(err));
    }
  }

  const gutterShift = effective.gutter && page.folio % 2 === 1 ? effective.gutter : 0;
  const cols = Math.max(1, Math.floor(effective.columns || 1));
  const areaW = page.w - 2 * effective.margin - (effective.gutter || 0);
  const colW = (areaW - (effective.channel || 14) * (cols - 1)) / cols;

  return (
    <div
      className={`leaf ${cropMode ? "crop-active" : ""}`}
      style={{
        filter: proofMode === "Grayscale" ? "grayscale(1)" : undefined,
        aspectRatio: `${page.w}/${page.h}`,
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        dragRef.current = null;
        setLivePin(null);
      }}
      onDoubleClick={handleDoubleClick}
      onWheel={handleWheel}
    >
      <canvas ref={canvasRef} />

      {/* Guides overlay: margins, columns, baseline grid */}
      {proofMode === "Guides" && (
        <svg className="guides-svg" viewBox={`0 0 ${page.w} ${page.h}`} preserveAspectRatio="none">
          <rect
            x={effective.margin + gutterShift}
            y={effective.margin}
            width={areaW}
            height={page.h - 2 * effective.margin}
            fill="none"
            stroke="#116c70"
            strokeWidth={0.7}
            strokeDasharray="3 2"
          />
          {cols > 1 &&
            Array.from({ length: cols }, (_, ci) => (
              <rect
                key={ci}
                x={effective.margin + gutterShift + ci * (colW + (effective.channel || 14))}
                y={effective.margin}
                width={colW}
                height={page.h - 2 * effective.margin}
                fill="none"
                stroke="#116c7055"
                strokeWidth={0.5}
              />
            ))}
          {effective.grid > 0 &&
            Array.from(
              { length: Math.floor((page.h - 2 * effective.margin) / effective.grid) },
              (_, gi) => {
                const gy = effective.margin + 10 + gi * effective.grid;
                return (
                  <line
                    key={gi}
                    x1={effective.margin + gutterShift}
                    x2={effective.margin + gutterShift + areaW}
                    y1={gy}
                    y2={gy}
                    stroke="#a54c2833"
                    strokeWidth={0.4}
                  />
                );
              },
            )}
        </svg>
      )}

      {/* Binding gutter loss overlay */}
      {proofMode === "Binding" && (
        <div
          className="binding-band"
          style={{
            [page.folio % 2 ? "left" : "right"]: 0,
            width: `${(100 * loss) / page.w}%`,
          }}
        />
      )}

      {/* Selected image frame overlay + resize handle + floating pill */}
      {selectedImg && (
        <div
          className={`obj-box ${cropMode ? "cropping" : ""}`}
          style={{
            left: `${(100 * selectedImg.x) / page.w}%`,
            top: `${(100 * selectedImg.y) / page.h}%`,
            width: `${(100 * selectedImg.w) / page.w}%`,
            height: `${(100 * selectedImg.h) / page.h}%`,
          }}
        >
          <div className="float-pill" onPointerDown={(e) => e.stopPropagation()}>
            <button
              className={cropMode ? "active" : ""}
              title="Pan & zoom crop directly on canvas (double-click)"
              onClick={() => setCropMode(!cropMode)}
            >
              <Crop />
              <span>{cropMode ? "Done crop" : "Crop"}</span>
            </button>
            <button
              title="Rotate 90°"
              onClick={() => {
                const asset = selectedImg.candidate || selectedImg.asset;
                const nextRot = ((selectedImg.grade?.rotate || 0) + 90) % 360;
                patchDoc(selectedImg.owner, {
                  slotFrames: { [selectedImg.slot]: { [asset]: { rotate: nextRot } } },
                }, "Rotate artwork");
              }}
            >
              <RotateCw />
            </button>
            <button
              title="Flip horizontal"
              onClick={() => {
                const asset = selectedImg.candidate || selectedImg.asset;
                patchDoc(selectedImg.owner, {
                  slotFrames: { [selectedImg.slot]: { [asset]: { flip: !selectedImg.grade?.flip } } },
                }, "Flip artwork");
              }}
            >
              <FlipHorizontal2 />
            </button>
            {selectedImg.slot === "lead" &&
              (["block", "left", "right", "inset", "plate"] as const).map((wMode) => (
                <button
                  key={wMode}
                  className={(effective.wrap || "block") === wMode ? "active" : ""}
                  onClick={() => patchDoc(selectedImg.owner, { wrap: wMode }, `Wrap ${wMode}`)}
                >
                  {wMode}
                </button>
              ))}
          </div>
          {!cropMode && (
            <span
              className="handle handle-s"
              title="Drag to resize frame height"
              onPointerDown={(e) => {
                e.stopPropagation();
                (e.currentTarget.parentElement!.parentElement as HTMLElement).setPointerCapture(e.pointerId);
                snapshotUndo();
                dragRef.current = {
                  kind: "frameResize",
                  op: selectedImg,
                  startPt: normPt(e),
                  startH: selectedImg.h,
                  startW: selectedImg.w,
                };
              }}
            />
          )}
        </div>
      )}

      {/* Selected note box overlay + width resize handle + floating mode pill */}
      {selectedNote && (
        <div
          className="obj-box note-box"
          style={{
            left: `${(100 * selectedNote.x) / page.w}%`,
            top: `${(100 * selectedNote.y) / page.h}%`,
            width: `${(100 * selectedNote.w) / page.w}%`,
            height: `${(100 * selectedNote.h) / page.h}%`,
          }}
        >
          <div className="float-pill" onPointerDown={(e) => e.stopPropagation()}>
            {(["inline", "margin", "overlay", "free", "facing", "foot", "end"] as const).map((mode) => (
              <button
                key={mode}
                className={(draft.design?.[selectedNote.owner]?.notes?.[selectedNote.note]?.mode || "") === mode ? "active" : ""}
                onClick={() =>
                  patchDoc(selectedNote.owner, { notes: { [selectedNote.note]: { mode } } }, `Note ${mode}`)
                }
              >
                {mode}
              </button>
            ))}
            <button
              title="Toggle pin"
              className={draft.design?.[selectedNote.owner]?.notes?.[selectedNote.note]?.pinned ? "active" : ""}
              onClick={() => {
                const pinned = !draft.design?.[selectedNote.owner]?.notes?.[selectedNote.note]?.pinned;
                patchDoc(selectedNote.owner, { notes: { [selectedNote.note]: { pinned } } }, "Pin note");
              }}
            >
              <Pin />
            </button>
          </div>
          <span
            className="handle handle-e"
            title="Drag to resize note width"
            onPointerDown={(e) => {
              e.stopPropagation();
              (e.currentTarget.parentElement!.parentElement as HTMLElement).setPointerCapture(e.pointerId);
              snapshotUndo();
              dragRef.current = { kind: "noteResize", box: selectedNote, startPt: normPt(e) };
            }}
          />
        </div>
      )}

      {/* Selected container layer handles (move, resize, rotate) */}
      {selectedLayerOp && (() => {
        const layerAngle =
          (selectedLayerOp.transforms || []).reduce(
            (sum: number, tr: any) => sum + (tr.angle || 0),
            0,
          );
        return (
          <div
            className="obj-box layer-box"
            style={{
              left: `${(100 * selectedLayerOp.x) / page.w}%`,
              top: `${(100 * selectedLayerOp.y) / page.h}%`,
              width: `${(100 * Math.max(24, selectedLayerOp.w || 80)) / page.w}%`,
              height: `${(100 * Math.max(20, selectedLayerOp.h || 30)) / page.h}%`,
              transform: layerAngle ? `rotate(${layerAngle}deg)` : undefined,
              transformOrigin: "0 0",
            }}
          >
            <span
              className="handle handle-rot"
              title="Drag to rotate container"
              onPointerDown={(e) => {
                e.stopPropagation();
                (e.currentTarget.parentElement!.parentElement as HTMLElement).setPointerCapture(e.pointerId);
                snapshotUndo();
                dragRef.current = {
                  kind: "layerRotate",
                  layerId: selectedLayerOp.layer,
                  owner: selectedLayerOp.owner || docId,
                  cx: selectedLayerOp.x + (selectedLayerOp.w || 60) / 2,
                  cy: selectedLayerOp.y + (selectedLayerOp.h || 30) / 2,
                };
              }}
            />
            <span
              className="handle handle-se"
              title="Drag to resize container"
              onPointerDown={(e) => {
                e.stopPropagation();
                (e.currentTarget.parentElement!.parentElement as HTMLElement).setPointerCapture(e.pointerId);
                snapshotUndo();
                const found = findLayer(draft.design?.[selectedLayerOp.owner || docId]?.layers, selectedLayerOp.layer);
                dragRef.current = {
                  kind: "layerResize",
                  layerId: selectedLayerOp.layer,
                  owner: selectedLayerOp.owner || docId,
                  startPt: normPt(e),
                  ow: found?.w || selectedLayerOp.w || 120,
                  oh: found?.h || selectedLayerOp.h || 40,
                };
              }}
            />
          </div>
        );
      })()}

      {/* Selected text highlight + floating contextual toolbar */}
      {selectedTextOps.map((o: any, i: number) => (
        <span
          key={i}
          className="text-sel"
          style={{
            left: `${(100 * o.x) / page.w}%`,
            top: `${(100 * (o.y - (o.size || 0))) / page.h}%`,
            width: `${(100 * o.w) / page.w}%`,
            height: `${(100 * (o.size * 1.25)) / page.h}%`,
          }}
        />
      ))}

      {firstTextOp && sourcePart && (
        <div
          className="float-pill text-pill"
          style={{
            left: `${Math.min(62, (100 * firstTextOp.x) / page.w)}%`,
            top: `${Math.max(2, (100 * (firstTextOp.y - firstTextOp.size)) / page.h - 6)}%`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {(
            [
              ["left", <AlignLeft key="l" />],
              ["center", <AlignCenter key="c" />],
              ["right", <AlignRight key="r" />],
              ["justify", <AlignJustify key="j" />],
            ] as const
          ).map(([al, icon]) => (
            <button
              key={al}
              className={(partStyle.align || effective.align) === al ? "active" : ""}
              title={`Align ${al}`}
              onClick={() =>
                patchDoc(target.owner, { parts: { [target.part]: { align: al } } }, `Align ${al}`)
              }
            >
              {icon}
            </button>
          ))}
          <button
            className={partStyle.hyphenate ? "active" : ""}
            title="Toggle English hyphenation"
            onClick={() =>
              patchDoc(
                target.owner,
                { parts: { [target.part]: { hyphenate: !partStyle.hyphenate } } },
                "Toggle hyphenation",
              )
            }
          >
            Hy-
          </button>
          <button
            className={partStyle.dropLines ? "active" : ""}
            title="Toggle 3-line drop cap"
            onClick={() =>
              patchDoc(
                target.owner,
                { parts: { [target.part]: { dropLines: partStyle.dropLines ? 0 : 3 } } },
                "Toggle drop cap",
              )
            }
          >
            Cap
          </button>
          <button
            className={partStyle.keep ? "active" : ""}
            title="Keep paragraph together"
            onClick={() =>
              patchDoc(
                target.owner,
                { parts: { [target.part]: { keep: !partStyle.keep } } },
                "Toggle keep",
              )
            }
          >
            Keep
          </button>
          <button
            title="Stage copy-fit wording change"
            onClick={() => {
              setCopyfitText(sourcePart.body);
              setCopyfitOpen(true);
            }}
          >
            <Scissors />
          </button>
          <button
            title="Pin review comment on this passage"
            onClick={() => {
              const region = [
                (100 * firstTextOp.x) / page.w,
                (100 * (firstTextOp.y - firstTextOp.size)) / page.h,
                Math.min(80, (100 * firstTextOp.w) / page.w),
                Math.min(20, (100 * firstTextOp.size * 2) / page.h),
              ];
              setPinDraft({
                page: target.page,
                region,
                owner: target.owner,
                part: target.part,
                quote: (target.quote || sourcePart.body || "").slice(0, 140),
              });
            }}
          >
            <MessageSquarePlus />
          </button>
        </div>
      )}

      {/* Persistent review pins for this page */}
      {!reading &&
        (draft.threads || [])
          .filter((t: any) => {
            const tg = t.currentTarget || t.target;
            if (!tg?.region || !Array.isArray(tg.region) || tg.region.length !== 4) return false;
            const ownerPage = page.owners?.[t.id] ?? (page.id === t.id ? page.index : -1);
            return ownerPage === (tg.page ?? 0);
          })
          .map((t: any) => {
            const tg = t.currentTarget || t.target;
            const closed = t.status === "resolved" || t.status === "rejected";
            return (
              <button
                key={t.finding}
                className={`saved-pin ${closed ? "closed" : "open"}`}
                title={`${t.status}: ${t.replies?.[0]?.body || "Review pin"}`}
                style={{
                  left: `${tg.region[0]}%`,
                  top: `${tg.region[1]}%`,
                  width: `${Math.max(2.5, tg.region[2])}%`,
                  height: `${Math.max(2.5, tg.region[3])}%`,
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setRail("Review");
                }}
              >
                <span>{closed ? "✓" : "!"}</span>
              </button>
            );
          })}

      {/* Note drag drop-zone feedback */}
      {noteDropZone && (
        <div className="drop-zone-pill">Snap: {noteDropZone}</div>
      )}

      {/* Overset / layout issue indicator on canvas */}
      {!reading && (page.issues || []).length > 0 && (
        <button
          className="page-issue-badge"
          title={page.issues.join(" · ")}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setToast(page.issues.join(" · "));
          }}
        >
          <AlertTriangle /> {page.issues.length}
        </button>
      )}

      {/* Semantic HTML Reading View for accessibility and native text selection */}
      {reading && (
        <article className="reading-layer" aria-label={`Page ${page.folio || 1}`}>
          {page.ops
            .filter((o: any) => o.type === "text" && !o.furniture && o.text)
            .map((o: any, i: number) => (
              <span
                key={i}
                style={{
                  left: `${(100 * o.x) / page.w}%`,
                  top: `${(100 * (o.y - o.size)) / page.h}%`,
                  fontSize: `${Math.max(8, o.size)}px`,
                }}
              >
                {o.text}
              </span>
            ))}
        </article>
      )}

      {/* Live drag pin rectangle */}
      {livePin && (
        <span
          className="pin"
          style={{
            left: `${livePin[0]}%`,
            top: `${livePin[1]}%`,
            width: `${livePin[2]}%`,
            height: `${livePin[3]}%`,
          }}
        />
      )}

      {/* Inline floating comment popover */}
      {pinDraft && pinDraft.page === (page.owners?.[pinDraft.owner] ?? page.index) && (
        <>
          <span
            className="pin"
            style={{
              left: `${pinDraft.region[0]}%`,
              top: `${pinDraft.region[1]}%`,
              width: `${pinDraft.region[2]}%`,
              height: `${pinDraft.region[3]}%`,
            }}
          />
          <div
            className="inline-popover"
            style={{
              left: `${Math.min(58, pinDraft.region[0])}%`,
              top: `${Math.min(72, pinDraft.region[1] + pinDraft.region[3] + 1)}%`,
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="row">
              <strong>Direction for agent</strong>
              <button onClick={() => setPinDraft(null)}>
                <X />
              </button>
            </div>
            <textarea
              autoFocus
              rows={3}
              placeholder="Describe the adjustment for this region…"
              value={commentBody}
              onChange={(e) => setCommentBody(e.target.value)}
            />
            <div className="row">
              <button className="primary" onClick={submitInlineComment}>
                <Send /> Pin comment
              </button>
            </div>
          </div>
        </>
      )}

      {/* Inline copy-fit popover */}
      {copyfitOpen && sourcePart && firstTextOp && (
        <div
          className="inline-popover"
          style={{
            left: `${Math.min(52, (100 * firstTextOp.x) / page.w)}%`,
            top: `${Math.min(68, (100 * firstTextOp.y) / page.h + 2)}%`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="row">
            <strong>Copy-fit proposal</strong>
            <button onClick={() => setCopyfitOpen(false)}>
              <X />
            </button>
          </div>
          <textarea
            autoFocus
            rows={4}
            value={copyfitText}
            onChange={(e) => setCopyfitText(e.target.value)}
          />
          <div className="row">
            <button className="primary" onClick={submitCopyfit}>
              Stage proposal
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
