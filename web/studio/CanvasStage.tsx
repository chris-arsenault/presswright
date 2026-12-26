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
  Move,
  Pin,
  RotateCw,
  Scissors,
  Send,
  Undo2,
  X,
} from "lucide-react";
import { advance, bindDocument, displayText, graphemes, paint, style } from "../engine";
import { hit } from "../geometry";
import { loadImage, send } from "../api";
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

function stripTemplateBindings(layers: any[]): any[] {
  return layers.map((item) => {
    const copy = { ...item };
    delete copy.partIndex;
    delete copy.anchorIndex;
    delete copy.slotIndex;
    if (Array.isArray(copy.children)) {
      copy.children = stripTemplateBindings(copy.children);
    }
    return copy;
  });
}

function hitOpAt(o: any, x: number, y: number): boolean {
  if (o.destinationPart) {
    return hit(
      {
        ...o,
        x: o.x - 5,
        y: o.y - 5,
        w: (o.w || 0) + 10,
        h: (o.h || 0.55) + 10,
      },
      x,
      y,
    );
  }
  return hit(o, x, y);
}

type DragState =
  | { kind: "note"; box: any; startPt: [number, number] }
  | { kind: "noteResize"; box: any; startPt: [number, number] }
  | { kind: "crop"; op: any; startPt: [number, number]; startGrade: any }
  | { kind: "frameResize"; op: any; startPt: [number, number]; startH: number; startW: number }
  | { kind: "layerMove"; layerId: string; owner: string; startPt: [number, number]; ox: number; oy: number }
  | { kind: "layerResize"; layerId: string; owner: string; startPt: [number, number]; ow: number; oh: number }
  | { kind: "layerRotate"; layerId: string; owner: string; cx: number; cy: number; parentAngle: number }
  | { kind: "partDrag"; partId: string; owner: string; startPt: [number, number]; startBefore: number; startIndent: number }
  | { kind: "titleDrag"; owner: string; startPt: [number, number]; startOffset: number }
  | { kind: "pin"; startPt: [number, number] };

export function SpreadLeaf({
  page,
  scale = 1.7,
  readonly = false,
}: {
  page: any;
  scale?: number;
  readonly?: boolean;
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
    setVol,
    openDoc,
    setPageIdx,
    setLayerPath,
    patchDoc,
    snapshotUndo,
    syncFromServer,
    recordAssetDimensions,
    setToast,
  } = useStudio();

  const leafRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const didMutateRef = useRef(false);
  const lastWheelUndoRef = useRef(0);
  const downPt = useRef<[number, number]>([0, 0]);
  const [livePin, setLivePin] = useState<number[] | null>(null);
  const [noteDropZone, setNoteDropZone] = useState<string>("");
  const [dragReadout, setDragReadout] = useState<string>("");
  const [commentBody, setCommentBody] = useState("");
  const [copyfitOpen, setCopyfitOpen] = useState(false);
  const [copyfitText, setCopyfitText] = useState("");

  const ownerDoc = book?.docs?.[page.focus || page.id || docId];
  const effective = ownerDoc ? style(ownerDoc, draft) : { margin: 49, gutter: 0, grid: 0, columns: 1, channel: 14, bleed: 9 };

  useEffect(() => {
    let active = true;
    const buf = document.createElement("canvas");
    const ctrl = new AbortController();
    const bleedOpts = {
      ...(!readonly && proofMode === "Bleed"
        ? { bleed: Number(effective.bleed ?? 9), cropMarks: !!draft?.settings?.cropMarks }
        : {}),
      signal: ctrl.signal,
    };
    paint(
      buf,
      page,
      async (k: string) => {
        const img = await loadImage(k);
        if (img && img.naturalWidth && img.naturalHeight) {
          recordAssetDimensions(k, img.naturalWidth, img.naturalHeight);
        }
        return img;
      },
      scale,
      bleedOpts,
    )
      .then(() => {
        if (active && !ctrl.signal.aborted && canvasRef.current && buf.width > 0 && buf.height > 0) {
          const el = canvasRef.current;
          el.width = buf.width;
          el.height = buf.height;
          el.getContext("2d")?.drawImage(buf, 0, 0);
        }
      })
      .catch(() => {});
    return () => {
      ctrl.abort();
      active = false;
    };
  }, [page, scale, readonly, proofMode, effective.bleed, draft?.settings?.cropMarks, recordAssetDimensions]);

  const loss = draft?.settings?.bindingLoss ?? draft?.settings?.binding ?? 24;
  const reading = !readonly && proofMode === "Reading";

  function normPt(e: React.PointerEvent | React.MouseEvent): [number, number] {
    const el = leafRef.current || (e.currentTarget as HTMLElement);
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return [0, 0];
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }

  function ensureDragUndo() {
    if (!didMutateRef.current) {
      snapshotUndo();
      didMutateRef.current = true;
    }
  }

  function effectiveForOwner(owner: string) {
    if (owner === (page.focus || page.id || docId)) return effective;
    const doc = book?.docs?.[owner];
    return doc ? style(doc, draft) : effective;
  }

  function layersForWrite(owner: string, layerId: string): any[] {
    const own = draft.design?.[owner]?.layers;
    if (own && findLayer(own, layerId)) return own;
    const ownerEff = effectiveForOwner(owner);
    return stripTemplateBindings(structuredClone(ownerEff.layers || own || []));
  }

  function handlePointerDown(e: React.PointerEvent) {
    if (readonly || reading) return;
    didMutateRef.current = false;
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
          !o.destinationPart &&
          hit(o, px, py) &&
          (!page.focus || o.owner === page.focus),
      );
    if (noteBox) {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = { kind: "note", box: noteBox, startPt: pt };
      return;
    }

    // Drag a container layer directly on the spread (hit-testing the full container box, not just glyph strokes).
    const hitLayerBox = (o: any) => {
      if (!o.layer || (page.focus && o.owner !== page.focus)) return false;
      if (hit(o, px, py)) return true;
      const ownTr = o.transforms?.length ? o.transforms[o.transforms.length - 1] : null;
      if (ownTr && ownTr.w && ownTr.h) {
        return hit({ x: ownTr.x, y: ownTr.y, w: ownTr.w, h: ownTr.h, transforms: o.transforms }, px, py);
      }
      return false;
    };
    const layerOp = [...page.ops].reverse().find(hitLayerBox);
    if (layerOp) {
      const owner = layerOp.owner || docId;
      const found =
        findLayer(draft.design?.[owner]?.layers, layerOp.layer) ||
        findLayer(effectiveForOwner(owner).layers, layerOp.layer);
      if (found) {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          kind: "layerMove",
          layerId: found.id,
          owner,
          startPt: pt,
          ox: found.x || 0,
          oy: found.y || 0,
        };
        return;
      }
    }

    // Drag a chapter/work title vertically to adjust titleOffsetY, or drag a prose passage to adjust spacing/indent.
    const textOp = [...page.ops]
      .reverse()
      .find(
        (o: any) =>
          o.type === "text" &&
          o.part &&
          !o.note &&
          !o.layer &&
          !o.furniture &&
          hit(o, px, py) &&
          (!page.focus || o.owner === page.focus),
      );
    if (textOp) {
      const owner = textOp.owner || docId;
      if (textOp.part === "title") {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          kind: "titleDrag",
          owner,
          startPt: pt,
          startOffset: Number(effectiveForOwner(owner).titleOffsetY || 0),
        };
        return;
      }
      const pSpec = draft.design?.[owner]?.parts?.[textOp.part] || {};
      const eff = effectiveForOwner(owner);
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = {
        kind: "partDrag",
        partId: textOp.part,
        owner,
        startPt: pt,
        startBefore: Number(pSpec.before ?? 0),
        startIndent: Number(pSpec.indent ?? eff.indent ?? 0),
      };
    }
  }

  function handlePointerMove(e: React.PointerEvent) {
    if (readonly) return;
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
      ensureDragUndo();
      const px = pt[0] * page.w;
      const py = pt[1] * page.h;
      const angle = Math.round(
        (Math.atan2(py - d.cy, px - d.cx) * 180) / Math.PI + 90 - d.parentAngle,
      );
      const layers = layersForWrite(d.owner, d.layerId);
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

    ensureDragUndo();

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
      const px = pt[0] * page.w;
      const py = pt[1] * page.h;
      const bx = Math.round(Math.max(0, Math.min(page.w - d.box.w, d.box.x + dxPt)));
      const by = Math.round(Math.max(0, Math.min(page.h - d.box.h, d.box.y + dyPt)));
      const owner = d.box.owner || docId;
      // Snap to overlay when pointer is over an image frame, margin when pointer is near outer edge, else free.
      const overImage = page.ops.some(
        (o: any) =>
          o.type === "image" &&
          o.slot !== "background" &&
          px >= o.x &&
          px <= o.x + o.w &&
          py >= o.y &&
          py <= o.y + o.h,
      );
      const verso = (page.folio || 1) % 2 === 0;
      const nearOuterMargin = verso
        ? px < effective.margin + 36
        : px > page.w - effective.margin - 36;
      if (overImage && !e.shiftKey) {
        setNoteDropZone("overlay");
        patchDoc(
          owner,
          { notes: { [d.box.note]: { mode: "overlay", width: null, x: null, y: null } } },
          "Place note as overlay",
          false,
        );
      } else if (nearOuterMargin && !e.shiftKey) {
        setNoteDropZone("margin");
        patchDoc(
          owner,
          { notes: { [d.box.note]: { mode: "margin", width: null, x: null, y: null } } },
          "Place note in margin",
          false,
        );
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
      const nx = Math.round(d.ox + dxPt);
      const ny = Math.round(d.oy + dyPt);
      setDragReadout(`Box X: ${nx} pt · Y: ${ny} pt`);
      const layers = layersForWrite(d.owner, d.layerId);
      patchDoc(
        d.owner,
        { layers: updateLayer(layers, d.layerId, { x: nx, y: ny }) },
        "Move container",
        false,
      );
      return;
    }

    if (d.kind === "titleDrag") {
      const offset = Math.round(Math.max(0, Math.min(240, d.startOffset + dyPt)));
      setDragReadout(`Title offset: ${offset} pt`);
      patchDoc(d.owner, { titleOffsetY: offset }, "Move chapter title", false);
      return;
    }

    if (d.kind === "partDrag") {
      if (Math.abs(dxPt) > Math.abs(dyPt) && Math.abs(dxPt) >= 4) {
        const indent = Math.round(Math.max(0, Math.min(120, d.startIndent + dxPt)));
        setDragReadout(`Indent: ${indent} pt`);
        patchDoc(d.owner, { parts: { [d.partId]: { indent } } }, "Adjust passage indent", false);
      } else {
        const before = Math.round(Math.max(0, Math.min(180, d.startBefore + dyPt)));
        setDragReadout(`Space before: ${before} pt`);
        patchDoc(d.owner, { parts: { [d.partId]: { before } } }, "Move passage spacing", false);
      }
      return;
    }

    if (d.kind === "layerResize") {
      const nw = Math.round(Math.max(24, d.ow + dxPt));
      const nh = Math.round(Math.max(20, d.oh + dyPt));
      setDragReadout(`Size: ${nw} × ${nh} pt`);
      const layers = layersForWrite(d.owner, d.layerId);
      patchDoc(
        d.owner,
        {
          layers: updateLayer(layers, d.layerId, {
            w: nw,
            h: nh,
          }),
        },
        "Resize container",
        false,
      );
    }
  }

  function handlePointerUp(e: React.PointerEvent) {
    if (readonly || reading) return;
    setNoteDropZone("");
    setDragReadout("");
    const pt = normPt(e);
    const d = dragRef.current;
    const didMutate = didMutateRef.current;
    dragRef.current = null;
    didMutateRef.current = false;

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
    if (
      d &&
      (didMutate ||
        moved >= 2 ||
        d.kind === "frameResize" ||
        d.kind === "noteResize" ||
        d.kind === "layerResize" ||
        d.kind === "layerRotate")
    ) {
      return;
    }

    const x = downPt.current[0] * page.w;
    const y = downPt.current[1] * page.h;
    const hitOp = [...page.ops]
      .reverse()
      .find(
        (o: any) =>
          (o.part || o.asset || o.note || o.layer || o.destination || o.destinationPart) &&
          hitOpAt(o, x, y) &&
          (!page.focus || !o.owner || o.owner === page.focus),
      );

    if (!hitOp) {
      setTarget(null);
      setLayerPath([]);
      setCropMode(false);
      return;
    }

    if (typeof hitOp.destination === "number" && hitOp.destination > 0) {
      useStudio.setState({ context: true, sandbox: false });
      setPageIdx(Math.max(0, hitOp.destination - 1));
      setToast(`Jumped to page ${hitOp.destination}`);
      return;
    }

    if (hitOp.destination && typeof hitOp.destination === "object") {
      const dest = hitOp.destination as {
        volume?: number;
        folio?: number;
        id?: string;
        part?: string;
      };
      if (typeof dest.volume === "number" && dest.volume >= 0) {
        setVol(dest.volume);
      }
      if (dest.id && book?.docs?.[dest.id]) {
        openDoc(dest.id);
      }
      if (typeof dest.folio === "number" && dest.folio > 0) {
        useStudio.setState({ context: true, sandbox: false });
        setPageIdx(Math.max(0, dest.folio - 1));
      }
      if (dest.id && dest.part) {
        setTarget({ owner: dest.id, part: dest.part, page: 0 });
      }
      if (typeof dest.volume === "number" && typeof dest.folio === "number" && dest.folio > 0) {
        setToast(`Jumped to Vol. ${dest.volume + 1}, p. ${dest.folio}`);
      } else if (typeof dest.folio === "number" && dest.folio > 0) {
        setToast(`Jumped to page ${dest.folio}`);
      } else if (dest.id) {
        setToast(`Opened ${book?.docs?.[dest.id]?.title || dest.id}`);
      }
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
    } else if (hitOp.note || hitOp.part || hitOp.destinationPart) {
      setRail("Design");
    }
  }

  function handleDoubleClick(e: React.MouseEvent) {
    if (readonly || reading) return;
    const pt = normPt(e);
    const px = pt[0] * page.w;
    const py = pt[1] * page.h;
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
    if (readonly || !cropMode || !target?.slot) return;
    e.preventDefault();
    const imgOp = page.ops.find(
      (o: any) =>
        o.type === "image" &&
        o.slot === target.slot &&
        (!target.owner || o.owner === target.owner),
    );
    if (!imgOp) return;
    const cur = imgOp.grade?.zoom || 1;
    const next = Number(Math.max(1, Math.min(6, cur - e.deltaY * 0.002)).toFixed(2));
    if (next === cur) return;
    const now = Date.now();
    if (now - lastWheelUndoRef.current > 600) {
      snapshotUndo();
    }
    lastWheelUndoRef.current = now;
    const asset = imgOp.candidate || imgOp.asset;
    patchDoc(
      imgOp.owner || docId,
      { slotFrames: { [imgOp.slot]: { [asset]: { zoom: next } } } },
      "Zoom crop",
      false,
    );
  }

  const selectedImg =
    !readonly && !reading && target?.slot
      ? page.ops.find(
          (o: any) => o.type === "image" && o.slot === target.slot && o.owner === target.owner,
        )
      : null;

  const selectedNote =
    !readonly && !reading && target?.note
      ? page.ops.find(
          (o: any) =>
            o.note === target.note &&
            o.type === "box" &&
            o.w > 2 &&
            !o.destinationPart &&
            o.owner === target.owner,
        )
      : null;

  const selectedLayerOp =
    !readonly && !reading && target?.layer
      ? page.ops.find(
          (o: any) => o.layer === target.layer && o.owner === target.owner && !o.note,
        ) ||
        page.ops.find((o: any) => o.layer === target.layer && o.owner === target.owner)
      : null;

  const selectedTextOps =
    !readonly && !reading && target?.part && !target.note && !target.slot
      ? page.ops.filter(
          (o: any) => o.type === "text" && o.part === target.part && o.owner === target.owner,
        )
      : [];

  // Bidirectional Note <-> Anchor Passage Highlight
  const anchorPartId =
    !readonly && !reading && target?.note && target?.owner
      ? (() => {
          const override = draft?.design?.[target.owner]?.notes?.[target.note]?.anchorPart;
          if (override) return override;
          const doc = book?.docs?.[target.owner];
          const srcNote = doc?.notes?.find((n: any) => n.id === target.note);
          if (srcNote?.part_id || srcNote?.part) return srcNote.part_id || srcNote.part;
          if (doc && srcNote) {
            const bound = bindDocument(doc, draft)?.notes?.find((n: any) => n.id === target.note);
            return bound?.part_id;
          }
          return undefined;
        })()
      : undefined;

  const anchorHighlightOps = anchorPartId
    ? page.ops.filter(
        (o: any) =>
          o.type === "text" &&
          !o.note &&
          (o.part === anchorPartId || o.part_id === anchorPartId) &&
          o.owner === target.owner,
      )
    : [];

  const anchoredNoteIds =
    !readonly && !reading && target?.part && !target.note && !target.slot && target?.owner
      ? (() => {
          const doc = book?.docs?.[target.owner];
          if (!doc?.notes?.length) return new Set<string>();
          const boundNotes = bindDocument(doc, draft)?.notes || doc.notes;
          const ids = new Set<string>();
          for (const n of boundNotes) {
            const boundPart =
              draft?.design?.[target.owner]?.notes?.[n.id]?.anchorPart ||
              n.part_id ||
              n.part;
            if (boundPart === target.part) ids.add(n.id);
          }
          return ids;
        })()
      : new Set<string>();

  const anchorHighlightNotes =
    anchoredNoteIds.size > 0
      ? page.ops.filter(
          (o: any) =>
            o.note &&
            o.type === "box" &&
            o.w > 2 &&
            !o.destinationPart &&
            o.owner === target.owner &&
            anchoredNoteIds.has(o.note),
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
          ...(branch ? { alternative: branch } : {}),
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
      ref={leafRef}
      className={`leaf ${!readonly && cropMode ? "crop-active" : ""}`}
      style={{
        filter: !readonly && proofMode === "Grayscale" ? "grayscale(1)" : undefined,
        aspectRatio: `${page.w}/${page.h}`,
      }}
      onPointerDown={readonly ? undefined : handlePointerDown}
      onPointerMove={readonly ? undefined : handlePointerMove}
      onPointerUp={readonly ? undefined : handlePointerUp}
      onPointerCancel={
        readonly
          ? undefined
          : () => {
              dragRef.current = null;
              didMutateRef.current = false;
              setLivePin(null);
              setNoteDropZone("");
              setDragReadout("");
            }
      }
      onDoubleClick={readonly ? undefined : handleDoubleClick}
      onWheel={readonly ? undefined : handleWheel}
    >
      <canvas ref={canvasRef} />

      {!readonly && (
        <>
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
                leafRef.current?.setPointerCapture(e.pointerId);
                didMutateRef.current = false;
                const startPt = normPt(e);
                downPt.current = startPt;
                dragRef.current = {
                  kind: "frameResize",
                  op: selectedImg,
                  startPt,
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
                onClick={() => {
                  const clearGeom =
                    mode === "margin" || mode === "overlay" || mode === "inline"
                      ? { width: null, x: null, y: null }
                      : {};
                  patchDoc(
                    selectedNote.owner,
                    { notes: { [selectedNote.note]: { mode, ...clearGeom } } },
                    `Note ${mode}`,
                  );
                }}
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
              leafRef.current?.setPointerCapture(e.pointerId);
              didMutateRef.current = false;
              const startPt = normPt(e);
              downPt.current = startPt;
              dragRef.current = { kind: "noteResize", box: selectedNote, startPt };
            }}
          />
        </div>
      )}

      {/* Selected container layer handles (move, resize, rotate) */}
      {selectedLayerOp && (() => {
        const transforms: any[] = selectedLayerOp.transforms || [];
        const ownTransform = transforms.length ? transforms[transforms.length - 1] : null;
        const parentTransforms = transforms.length > 1 ? transforms.slice(0, -1) : [];
        const layerTextOps =
          selectedLayerOp.type === "text" &&
          (ownTransform?.w == null || ownTransform?.h == null)
            ? page.ops.filter(
                (o: any) =>
                  o.layer === selectedLayerOp.layer &&
                  o.owner === selectedLayerOp.owner &&
                  o.type === "text" &&
                  !o.note,
              )
            : [];
        const lx = ownTransform?.x ?? selectedLayerOp.x ?? 0;
        const ly =
          ownTransform?.y ??
          (selectedLayerOp.type === "text"
            ? (selectedLayerOp.y ?? 0) - (selectedLayerOp.size || 0)
            : (selectedLayerOp.y ?? 0));
        const lw =
          ownTransform?.w ??
          (layerTextOps.length
            ? Math.max(...layerTextOps.map((o: any) => o.w || 0), 0) || 80
            : (selectedLayerOp.w ?? 80));
        const lh =
          ownTransform?.h ??
          selectedLayerOp.h ??
          (layerTextOps.length
            ? Math.max(
                (selectedLayerOp.size || 12) * 1.25,
                Math.max(
                  ...layerTextOps.map((o: any) => (o.y ?? ly) + (o.size || 12) * 0.25),
                ) - ly,
              )
            : selectedLayerOp.type === "text" && selectedLayerOp.size
              ? selectedLayerOp.size * 1.25
              : 30);
        const boxW = Math.max(24, lw);
        const boxH = Math.max(20, lh);

        // Compose exact linear 2x2 matrix A = A_0 * ... * A_{n-1} matching geometry.ts surface()
        // and map container origin (lx, ly) through ancestor/own transforms without double-translating.
        let a = 1;
        let b = 0;
        let c = 0;
        let d = 1;
        for (const tr of transforms) {
          const rad = ((tr.angle || 0) * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          const sx = tr.scale ?? 1;
          const qa = cos * sx;
          const qb = sin * sx;
          const qc = -sin;
          const qd = cos;
          const na = a * qa + c * qb;
          const nb = b * qa + d * qb;
          const nc = a * qc + c * qd;
          const nd = b * qc + d * qd;
          a = na;
          b = nb;
          c = nc;
          d = nd;
        }
        let ox = lx;
        let oy = ly;
        for (let i = transforms.length - 1; i >= 0; i--) {
          const tr = transforms[i];
          const rad = ((tr.angle || 0) * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          const sx = tr.scale ?? 1;
          const dx = (ox - tr.x) * sx;
          const dy = oy - tr.y;
          ox = tr.x + dx * cos - dy * sin;
          oy = tr.y + dx * sin + dy * cos;
        }
        const isIdentity =
          Math.abs(a - 1) < 1e-6 &&
          Math.abs(b) < 1e-6 &&
          Math.abs(c) < 1e-6 &&
          Math.abs(d - 1) < 1e-6;
        const cssTransform = isIdentity
          ? undefined
          : `matrix(${a.toFixed(6)}, ${b.toFixed(6)}, ${c.toFixed(6)}, ${d.toFixed(6)}, 0, 0)`;
        const cx = ox + a * (boxW / 2) + c * (boxH / 2);
        const cy = oy + b * (boxW / 2) + d * (boxH / 2);
        const parentAngle = parentTransforms.reduce(
          (sum: number, tr: any) => sum + (tr.angle || 0),
          0,
        );
        return (
          <div
            className="obj-box layer-box"
            style={{
              left: `${(100 * ox) / page.w}%`,
              top: `${(100 * oy) / page.h}%`,
              width: `${(100 * boxW) / page.w}%`,
              height: `${(100 * boxH) / page.h}%`,
              transform: cssTransform,
              transformOrigin: "0 0",
            }}
          >
            {(() => {
              const owner = selectedLayerOp.owner || docId;
              const foundLayer =
                findLayer(draft.design?.[owner]?.layers, selectedLayerOp.layer) ||
                findLayer(effectiveForOwner(owner).layers, selectedLayerOp.layer);
              return foundLayer?.sourcePart ? (
                <div className="float-pill" onPointerDown={(e) => e.stopPropagation()}>
                  <button
                    title="Return this mounted passage back to flowing prose"
                    onClick={() => {
                      const nextLayers = layersForWrite(owner, selectedLayerOp.layer).filter(
                        (l: any) => l.id !== selectedLayerOp.layer,
                      );
                      patchDoc(owner, { layers: nextLayers }, "Return passage to flow");
                      setTarget(null);
                      setLayerPath([]);
                    }}
                  >
                    <Undo2 /> Return to flow
                  </button>
                </div>
              ) : null;
            })()}
            <span
              className="handle handle-rot"
              title="Drag to rotate container"
              onPointerDown={(e) => {
                e.stopPropagation();
                leafRef.current?.setPointerCapture(e.pointerId);
                didMutateRef.current = false;
                downPt.current = normPt(e);
                dragRef.current = {
                  kind: "layerRotate",
                  layerId: selectedLayerOp.layer,
                  owner: selectedLayerOp.owner || docId,
                  cx,
                  cy,
                  parentAngle,
                };
              }}
            />
            <span
              className="handle handle-se"
              title="Drag to resize container"
              onPointerDown={(e) => {
                e.stopPropagation();
                leafRef.current?.setPointerCapture(e.pointerId);
                didMutateRef.current = false;
                const startPt = normPt(e);
                downPt.current = startPt;
                const owner = selectedLayerOp.owner || docId;
                const found =
                  findLayer(draft.design?.[owner]?.layers, selectedLayerOp.layer) ||
                  findLayer(effectiveForOwner(owner).layers, selectedLayerOp.layer);
                dragRef.current = {
                  kind: "layerResize",
                  layerId: selectedLayerOp.layer,
                  owner,
                  startPt,
                  ow: found?.w || lw,
                  oh: found?.h || lh,
                };
              }}
            />
          </div>
        );
      })()}

      {/* Bidirectional Note <-> Anchor Passage Highlight */}
      {anchorHighlightOps.map((o: any, i: number) => (
        <span
          key={`ah-t-${i}`}
          className="anchor-hi"
          style={{
            position: "absolute",
            pointerEvents: "none",
            left: `${(100 * o.x) / page.w}%`,
            top: `${(100 * (o.y - (o.size || 0))) / page.h}%`,
            width: `${(100 * o.w) / page.w}%`,
            height: `${(100 * ((o.size || 10) * 1.25)) / page.h}%`,
            background: "rgba(17, 108, 112, 0.14)",
            outline: "1px dashed rgba(17, 108, 112, 0.65)",
            zIndex: 3,
          }}
        />
      ))}
      {anchorHighlightNotes.map((o: any, i: number) => (
        <span
          key={`ah-n-${i}`}
          className="anchor-hi"
          style={{
            position: "absolute",
            pointerEvents: "none",
            left: `${(100 * o.x) / page.w}%`,
            top: `${(100 * o.y) / page.h}%`,
            width: `${(100 * o.w) / page.w}%`,
            height: `${(100 * o.h) / page.h}%`,
            background: "rgba(153, 72, 47, 0.10)",
            outline: "1.5px dashed rgba(153, 72, 47, 0.72)",
            zIndex: 3,
          }}
        />
      ))}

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
            title="Float this passage as a freely draggable text box"
            onClick={() => {
              const owner = target.owner || docId;
              const minX = Math.min(...selectedTextOps.map((o: any) => o.x));
              const minY = Math.min(...selectedTextOps.map((o: any) => o.y - (o.size || 12)));
              const maxX = Math.max(...selectedTextOps.map((o: any) => o.x + (o.w || 120)));
              const maxY = Math.max(...selectedTextOps.map((o: any) => o.y + (o.size || 12) * 0.4));
              const boxId = crypto.randomUUID();
              const pageNum = page.owners?.[owner] ?? page.index ?? 0;
              const existing = draft.design?.[owner]?.layers
                ? structuredClone(draft.design[owner].layers)
                : stripTemplateBindings(structuredClone(effectiveForOwner(owner).layers || []));
              const newBox = {
                id: boxId,
                page: pageNum,
                x: Math.round(minX),
                y: Math.round(minY),
                w: Math.round(Math.max(120, maxX - minX + 12)),
                h: Math.round(Math.max(44, maxY - minY + 14)),
                sourcePart: target.part,
                size: Math.round(firstTextOp.size || effective.size || 11.8),
                font: firstTextOp.font ?? 0,
                border: 0.5,
                exclude: true,
              };
              patchDoc(owner, { layers: [...existing, newBox] }, "Float passage as text box");
              setLayerPath([boxId]);
              setTarget({ owner, layer: boxId, page: pageNum });
              setToast("Passage floated — drag box anywhere on the page");
            }}
          >
            <Move /> Float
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
                page: page.owners?.[target.owner] ?? page.index ?? target.page ?? 0,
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

      {/* Note drag drop-zone / live text drag readout feedback */}
      {(noteDropZone || dragReadout) && (
        <div className="drop-zone-pill">
          {noteDropZone ? `Snap: ${noteDropZone}` : dragReadout}
        </div>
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
        </>
      )}
    </div>
  );
}
