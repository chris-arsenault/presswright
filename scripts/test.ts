import assert from "node:assert/strict";
import { init, names, compose, arrange } from "../web/engine";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
init(names.map((n) => new Uint8Array(fs.readFileSync("public/" + n)).buffer));
const key = randomUUID();
const doc = {
  id: key,
  title: key,
  kind: "prose",
  runningTitle: key,
  volumeTitle: key,
  structure: "flow",
  notes: [],
  art: [],
  slots: [],
  parts: Array.from({ length: 25 }, (_, i) => ({
    id: String(i),
    body: key.repeat(1),
  })),
};
const other = { ...doc, id: randomUUID(), structure: "inset" };
const s = {
  design: { [other.id]: { insertAfter: { document: key, part: "2" } } },
  templates: {},
};
const ordered = arrange([doc, other], s);
assert.equal(ordered.length, 3);
assert.equal(ordered[1].id, other.id);
assert.deepEqual([...ordered[0].parts, ...ordered[2].parts], doc.parts);
const pages = compose(doc, s);
assert.ok(pages.length);
assert.deepEqual(pages, compose(doc, s));
console.log("Arrangement and repeat composition passed");

import { volumeComposer, spread } from "../web/volume";
import { jacket } from "../web/cover";
const note = randomUUID(),
  label = randomUUID();
const b = {
  title: label,
  volumes: [label],
  docs: {
    [doc.id]: {
      ...doc,
      notes: [{ id: note, part_id: "4", text: label, anchor: key }],
    },
    [other.id]: other,
  },
};
const state = {
  ...s,
  orders: [[key, other.id]],
  settings: {
    contents: true,
    index: true,
    signature: 4,
    covers: { 0: { spine: 20, flap: 10 } },
  },
};
const layout = volumeComposer();
const binding = layout(b, state, 0);
assert.equal(binding.toc.length, 2);
assert.equal(binding.pages.length % 4, 0);
assert.equal(binding.pages[0].generated, "Contents");
assert.ok(binding.pages.some((p) => p.generated === "Index"));
assert.equal(
  binding.pages.filter((p) => p.ops.some((o) => o.note === note)).length,
  1,
);
assert.equal(spread(binding.pages, binding.pages[0]).length, 1);
assert.deepEqual(
  spread(binding.pages, binding.pages[2]).map((p) => p.folio),
  [2, 3],
);
assert.equal(jacket(b, state, 0).w, 1048);
assert.deepEqual(binding, layout(b, state, 0));
console.log(
  "Volume boundaries, directory, jacket and stable note bindings passed",
);
const short = (id: string) => ({
  ...doc,
  id,
  structure: "work",
  title: "A",
  parts: [doc.parts[0]],
});
const pair = { ...b, docs: { [key]: short(key), [other.id]: short(other.id) } };
const compact = {
  ...state,
  settings: {},
  design: { [other.id]: { start: "continuous" } },
};
const one = layout(pair, compact, 0);
assert.equal(one.pages.length, 1);
assert.deepEqual(Object.keys(one.pages[0].owners!), [key, other.id]);
assert.equal(one.pages[0].ops.filter((o) => o.part === "folio").length, 1);
assert.deepEqual(
  one.toc.map((t) => t.page),
  [1, 1],
);
assert.ok(one.pages[0].ops[0].proofOnly);
assert.equal(layout(pair, { ...compact, design: {} }, 0).pages.length, 2);
import { trace, lineRegion, ellipse } from "../web/contour";
import { shape } from "../web/typography";
const band = { x: 100, y: 0, w: 100, h: 100, clearance: 0, contour: ellipse() };
assert.ok(
  lineRegion(0, 200, 0, 5, [band]).w > lineRegion(0, 200, 40, 10, [band]).w,
);
assert.equal(lineRegion(0, 200, 50, 10, [{ ...band, contour: null }]).w, 100);
assert.equal(trace(new Uint8ClampedArray([0, 0, 0, 255]), 1, 1).length, 4);
assert.equal(
  shape("fi", 0, 12, 0, { features: { liga: true } }).glyphs.length,
  1,
);
assert.equal(
  shape("fi", 0, 12, 0, { features: { liga: false } }).glyphs.length,
  2,
);
import { audit } from "../web/bindings";
const third = randomUUID();
const cross = {
  ...pair,
  volumes: [label, third],
  docs: { ...pair.docs, [third]: short(third) },
};
const link = {
  ...compact,
  orders: [[key], [third, other.id]],
  design: {
    [key]: {
      parts: {
        [doc.parts[0].id]: {
          references: [{ id: other.id, part: doc.parts[0].id }],
        },
      },
    },
  },
};
const getPage = (o: string[][]) =>
  layout(cross, { ...link, orders: o }, 0).pages[0].ops.find((o) => o.locator)
    ?.destination;
assert.equal(getPage(link.orders).folio, 2);
assert.equal(getPage([[key], [other.id, third]]).folio, 1);
assert.deepEqual(audit(pair, compact, one.pages, [key, other.id]).issues, []);
assert.equal(audit(pair, compact, [], [key, other.id]).issues.length, 2);
console.log(
  "Contour bounds, OpenType ligatures, reference renumbering and binding audit passed",
);
import { bindDocument } from "../web/engine";
const quote = key.slice(0, 6),
  end = key.slice(6, 12);
const span = {
  ...doc,
  parts: [
    { id: key, body: quote },
    { id: other.id, body: end },
  ],
  notes: [{ id: note, anchor: quote + "\n\n" + end, text: label }],
};
assert.equal(bindDocument(span, state).notes[0].part_id, other.id);
const repeated = { ...span, parts: [...span.parts, ...span.parts] };
assert.equal(bindDocument(repeated, state).notes[0].unresolved, "ambiguous");
assert.equal(
  bindDocument(repeated, {
    design: { [key]: { notes: { [note]: { anchorPart: key } } } },
  }).notes[0].part_id,
  key,
);
console.log("Cross-paragraph anchors, ambiguity and explicit repair passed");
import { crop, graphemes, draw } from "../web/engine";
import { createCanvas } from "@napi-rs/canvas";
import { hit } from "../web/geometry";
assert.equal(graphemes("a\u0301").length, 1);
const blocks = {
  ...doc,
  parts: Array.from({ length: 45 }, (_, i) => ({
    id: String(i),
    body: "A line " + i,
  })),
};
const mult = compose(blocks, { ...s, design: { [key]: { columns: 2 } } });
assert.ok(mult[0].ops.some((o) => o.column === 1));
assert.equal(
  new Set(mult.flatMap((p) => p.ops.map((o) => o.part_id).filter(Boolean)))
    .size,
  45,
);
const feature = compose(
  {
    ...blocks,
    parts: [
      { id: "a", body: "A *word* here" },
      { id: "b", body: "Left\tRight" },
      { id: "c", body: "Mounted" },
    ],
  },
  {
    ...s,
    design: {
      [key]: {
        parts: { b: { tabs: [96] } },
        layers: [
          {
            x: 20,
            y: 320,
            angle: 90,
            children: [{ x: 5, y: 5, w: 110, h: 40, sourcePart: "c" }],
          },
        ],
      },
    },
  },
);
const ink = feature.flatMap((p) => p.ops);
assert.ok(ink.some((o) => o.part_id === "a" && o.font === 2));
assert.equal(
  ink.find((o) => o.text === "Right").x - ink.find((o) => o.text === "Left").x,
  96,
);
assert.equal(ink.filter((o) => o.part_id === "c").length, 1);
assert.ok(
  hit(
    ink.find((o) => o.text === "Mounted"),
    17,
    326,
  ),
);
const spans = compose(
  { ...doc, art: [key] },
  { ...s, design: { [key]: { wrap: "crossover" } } },
);
const halves = spans.flatMap((p) => p.ops).filter((o) => o.asset);
assert.equal(halves.length, 2);
const image = createCanvas(2000, 1200);
const [a1, a2] = halves.map((o) => crop(o, image));
assert.ok(a2[0] > a1[0] && a2[0] < a1[0] + a1[2]);
const c = createCanvas(50, 50);
const ctx = c.getContext("2d");
image.getContext("2d").fillStyle = "#808080";
image.getContext("2d").fillRect(0, 0, 2000, 1200);
draw(
  ctx,
  {
    x: 0,
    y: 0,
    w: 50,
    h: 50,
    type: "image",
    grade: { exposure: 1, temperature: 0.2, sharpen: 0.5 },
  },
  image,
);
assert.ok(ctx.getImageData(5, 5, 1, 1).data[0] > 220);
const long = compose(
  {
    ...blocks,
    notes: [
      { id: note, part_id: "0", anchor: "A line", text: "word ".repeat(2300) },
    ],
  },
  {
    ...s,
    design: { [key]: { notes: { [note]: { mode: "end", split: true } } } },
  },
);
assert.ok(long.filter((p) => p.ops.some((o) => o.note === note)).length > 1);
console.log(
  "Columns, emphasis, tab stops, transformed source frames, crossover, grade and note continuation passed",
);
import { promote, instantiate } from "../web/templates";
const reusable = promote(
  [{ sourcePart: "a", children: [{ sourcePart: "b" }] }],
  { parts: [{ id: "a" }, { id: "b" }] },
);
assert.equal(
  instantiate(reusable, blocks, {} as any)[0].children[0].sourcePart,
  "1",
);
assert.equal(JSON.stringify(reusable).includes("sourcePart"), false);
import { endpaper } from "../web/cover";
const dims = {
  settings: {
    w: 500,
    h: 720,
    covers: {
      0: {
        spine: 20,
        flap: 30,
        boardWidth: 520,
        boardHeight: 740,
        hinge: 15,
        turnIn: 12,
        endAsset: key,
      },
    },
  },
};
const wrap = jacket(b, dims, 0);
assert.deepEqual([wrap.w, wrap.h], [1174, 764]);
assert.equal(endpaper(dims, 0).w, 1000);
const noteTest = compose(b.docs[key], {
  ...state,
  design: {
    [key]: {
      notes: { [note]: { mode: "overlay", fallbacks: ["overlay", "inline"] } },
    },
  },
});
assert.ok(
  noteTest.flatMap((p) => p.issues).some((v) => v.includes("→ inline")),
);
import { lineRegions } from "../web/contour";
const centered = { x: 80, y: 0, w: 60, h: 40, clearance: 0, contour: null };
const dual = lineRegions(0, 220, 10, 12, [centered], 40);
assert.equal(dual.length, 2);
assert.equal(dual[0].w, 80);
assert.equal(dual[1].w, 80);
const italicProse = compose(
  {
    ...blocks,
    parts: [
      {
        id: "emp",
        body: "Chronicles of *extraordinary* ***counterintelligence*** expeditions across the glaciers.",
      },
    ],
  },
  {
    ...s,
    design: {
      [key]: { parts: { emp: { hyphenate: true, dropLines: 2 } } },
    },
  },
);
const empOps = italicProse.flatMap((p) => p.ops).filter((o) => o.part_id === "emp");
assert.ok(empOps.some((o) => o.font === 2));
assert.ok(empOps.some((o) => o.font === 5));
assert.ok(empOps.some((o) => o.size > 20), "Drop cap preserved alongside inline emphasis");
console.log("Emphasis with drop cap, bold-italic, and multi-interval wrap passed");
