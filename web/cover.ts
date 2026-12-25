import { defaults, fonts, type Page } from "./engine";
export function jacket(book: any, s: any, volume: number, plate = false): Page {
  const t = { ...defaults, ...s.settings },
    spec = t.covers?.[volume] || {};
  const spine = Number(spec.spine || 0),
    flap = Number(spec.flap || 0);
  if (!(spine > 0 && spine < 600 && flap >= 0 && flap < 1000))
    throw Error("Enter printer-supplied spine and flap dimensions");
  const board = spec.boardWidth || t.w,
    hinge = spec.hinge || 0,
    turn = spec.turnIn || 0;
  if (board < 100 || hinge < 0 || turn < 0)
    throw Error("Invalid board dimensions");
  const w = 2 * (board + hinge + turn) + spine + 2 * flap,
    h = (spec.boardHeight || t.h) + 2 * turn,
    b = t.bleed;
  const p: Page = {
    id: "",
    generated: plate ? "Finishing mask" : "Cover",
    folio: 1,
    index: 0,
    w,
    h,
    ops: [],
    issues: [],
  };
  function label(text: string, x: number, y: number, size: number, font = 1) {
    const width = fonts[font].getAdvanceWidth(text, size);
    if (width > board - 2 * t.margin) p.issues.push("Cover type exceeds panel");
    p.ops.push({
      type: "text",
      text,
      x: x - width / 2,
      y,
      size,
      font,
      tracking: 0,
      w: width,
      color: plate ? "#000000" : spec.ink || t.ink,
    });
  }
  if (!plate) {
    p.ops.push({
      type: "box",
      x: 0,
      y: 0,
      w,
      h,
      proofOnly: !(spec.printPaper ?? t.printPaper),
      color: spec.paper || t.paper,
    });
    if (spec.asset)
      p.ops.push({
        type: "image",
        slot: "cover",
        asset: spec.asset,
        x: -b,
        y: -b,
        w: w + 2 * b,
        h: h + 2 * b,
        grade: spec.grade || {},
      });
  }
  const center = w - flap - turn - board / 2;
  if (!spec.noTitle) {
    label(book.title, center, spec.top || h * 0.37, spec.size || 28);
    label(
      (s.volumes || book.volumes)[volume],
      center,
      (spec.top || h * 0.37) + (spec.size || 28) + 14,
      12,
      0,
    );
  }
  for (const layer of spec.layers || []) {
    if (plate && !layer.mask) continue;
    if (layer.text)
      label(layer.text, layer.x, layer.y, layer.size || 14, layer.font || 0);
    else
      p.ops.push({
        ...layer,
        type: "box",
        color: plate ? "#000000" : layer.color || t.ink,
      });
  }
  if (!plate) {
    for (const x of [
      turn,
      turn + flap,
      turn + flap + board,
      w / 2 - spine / 2,
      w / 2 + spine / 2,
      w - turn - flap - board,
      w - turn - flap,
      w - turn,
    ])
      if (x > 0 && x < w)
        p.ops.push({
          type: "box",
          x,
          y: 0,
          w: 0.6,
          h,
          color: "#b66147",
          proofOnly: true,
        });
  }
  if (plate && !p.ops.length) throw Error("The finishing mask has no marks");
  return p;
}

export function endpaper(s: any, volume: number): Page {
  const t = { ...defaults, ...s.settings },
    spec = t.covers?.[volume] || {},
    w = spec.endWidth || 2 * t.w,
    h = spec.endHeight || t.h,
    b = t.bleed;
  if (!spec.endAsset) throw Error("Select endpaper artwork");
  return {
    id: "",
    index: 0,
    w,
    h,
    folio: 1,
    generated: "Endpaper",
    issues: [],
    ops: [
      {
        type: "image",
        slot: "endpaper",
        asset: spec.endAsset,
        x: -b,
        y: -b,
        w: w + 2 * b,
        h: h + 2 * b,
        grade: spec.endGrade || {},
      },
      {
        type: "box",
        x: w / 2,
        y: 0,
        w: 0.5,
        h,
        color: "#b66147",
        proofOnly: true,
      },
    ],
  };
}
