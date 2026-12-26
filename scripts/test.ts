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
    10,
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

// Sub-Plan 2 regressions: multi-column opener, punctuation glue, rotated exclusions,
// layer baseline, verso outer margin, pinned note lock, dual headings, cross-volume index.
import { blocked } from "../web/contour";
import { runLocalPreflight } from "../web/preflight";

// 1. Multi-column opener never overwritten by column 2
const longBody = Array.from({ length: 70 }, (_, i) => `Passage number ${i + 1} with glacier records.`).join(" ");
const colDoc = {
  ...blocks,
  id: "col-doc",
  title: "External Chronicle Title",
  heading: "Internal Opener Heading",
  parts: [{ id: "pcol", body: longBody }],
};
const colPages = compose(colDoc, {
  ...s,
  design: { "col-doc": { columns: 2, channel: 14 } },
});
const p0 = colPages[0];
const titleOps = p0.ops.filter((o) => o.part === "title");
assert.ok(titleOps.map((o) => o.text).join(" ").includes("Internal Opener"));
const titleBottom = Math.max(...titleOps.map((o) => o.y));
const col2Ops = p0.ops.filter((o) => o.column === 1);
assert.ok(col2Ops.length > 0, "Expected text to flow into column 2");
assert.ok(
  Math.min(...col2Ops.map((o) => o.y - o.size)) >= titleBottom,
  "Column 2 must start below page 1 opener heading",
);

// 2. Inline emphasis punctuation glue (*word*,) + non-Lora family preservation
const punctPages = compose(
  {
    ...blocks,
    id: "punct",
    parts: [{ id: "pp", body: "Notice *glacier*, then **ice**." }],
  },
  { ...s, design: { punct: { font: 0 } } },
);
const pOps = punctPages[0].ops.filter((o) => o.part_id === "pp");
const gl = pOps.find((o) => o.text === "glacier");
const comma = pOps.find((o) => o.text === ",");
assert.ok(gl && comma, "Expected separate styled glacier and comma ops");
assert.ok(
  Math.abs(comma.x - (gl.x + gl.w)) < 0.2,
  `Comma must glue directly to italic word without space (gap=${comma.x - (gl.x + gl.w)})`,
);
const customFamilyPages = compose(
  {
    ...blocks,
    id: "dejavu",
    parts: [{ id: "dj", body: "Keep *family* intact." }],
  },
  { ...s, design: { dejavu: { font: 3 } } },
);
assert.ok(
  customFamilyPages[0].ops
    .filter((o) => o.part_id === "dj")
    .every((o) => o.font === 3),
  "Inline emphasis must not hijack non-Lora family back to Lora",
);

// 3. Rotated exclusion bounds & layer line-0 baseline
const rotSpan = blocked({ x: 100, y: 100, w: 80, h: 40, angle: 90, clearance: 0 }, 110, 130);
assert.ok(rotSpan && rotSpan[0] < 100 && rotSpan[1] <= 101, "90-deg rotation extends left of origin");
const layerPages = compose(
  { ...blocks, id: "lay", parts: [{ id: "lp", body: "Body" }] },
  {
    ...s,
    design: {
      lay: {
        layers: [{ id: "box1", page: 0, x: 60, y: 200, w: 150, h: 40, text: "Notice line", size: 12, clip: true }],
      },
    },
  },
);
const layText = layerPages[0].ops.find((o) => o.layer === "box1" && o.type === "text");
assert.ok(layText && layText.y >= 211, "Layer line 0 baseline must sit inside container top");

// 4. Verso outer margin note + pinned note lock
const versoPages = compose(
  {
    ...blocks,
    id: "verso-doc",
    firstFolio: 2,
    parts: [{ id: "vp", body: "Opening glacier line." }],
    notes: [{ id: "vn", text: "Note with *italic* text.", part: "vp", anchor: "glacier", display: "margin" }],
  },
  {
    ...s,
    design: {
      "verso-doc": {
        noteMode: "inline",
        notes: { vn: { pinned: true } },
      },
    },
  },
);
const vnBox = versoPages[0].ops.find((o) => o.note === "vn" && o.type === "box" && o.w > 2);
assert.ok(vnBox && vnBox.x === 49, "Pinned verso margin note must stay in left outer margin");
assert.ok(
  versoPages[0].ops.some((o) => o.note === "vn" && o.type === "text" && o.font === 2),
  "Note body must preserve inline italic emphasis",
);

// 5. Cross-volume compendium Index + shared local preflight
const twoVolBook = {
  ...b,
  volumes: ["Volume I", "Volume II"],
  docs: {
    d1: { ...blocks, id: "d1", title: "Glacier One", indexTerms: ["Glacier"] },
    d2: { ...blocks, id: "d2", title: "Glacier Two", indexTerms: ["Glacier", "Tide"] },
  },
};
const twoVolState = {
  ...state,
  orders: [["d1"], ["d2"]],
  volumes: ["Volume I", "Volume II"],
  settings: { ...state.settings, index: true },
  design: {},
};
const v2Out = volumeComposer()(twoVolBook, twoVolState, 1);
const idxText = v2Out.pages
  .filter((pg) => pg.generated === "Index")
  .flatMap((pg) => pg.ops.filter((o) => o.type === "text").map((o) => o.text))
  .join(" ");
assert.ok(idxText.includes("I·") && idxText.includes("II·"), "Index must combine Volume I and II locators");
const localDiag = runLocalPreflight(twoVolBook, twoVolState, v2Out.pages, Object.values(twoVolBook.docs));
assert.ok(Array.isArray(localDiag));
console.log("Multi-col opener, punctuation glue, rotated exclusions, verso/rich notes, and cross-volume index passed");

// Pass-3 regressions: partRange + audit, DP paragraphBreaks + hyphenate + overflowing joinPrev,
// mountedNotes container ID & unclipped transforms, spread() verso parity, multi-volume Index parseDestination.

// 1. partRange filtering + audit() produces zero phantom binding-loss diagnostics
const rangedDoc = {
  ...blocks,
  id: "ranged-doc",
  title: "Ranged Chronicle",
  parts: [
    { id: "rp-0", body: "Excluded opening passage with alpha marker." },
    { id: "rp-1", body: "Included first passage with beta marker." },
    { id: "rp-2", body: "Included second passage with gamma marker." },
    { id: "rp-3", body: "Excluded closing passage with delta marker." },
  ],
  notes: [
    { id: "rn-0", part_id: "rp-0", anchor: "alpha", text: "Note on excluded start." },
    { id: "rn-1", part_id: "rp-1", anchor: "beta", text: "Note on included first." },
    { id: "rn-2", part_id: "rp-2", anchor: "gamma", text: "Note on included second." },
    { id: "rn-3", part_id: "rp-3", anchor: "delta", text: "Note on excluded end." },
  ],
  slots: [
    { id: "lead", asset: "lead.png", role: "opener" },
    { id: "sl-0", asset: "s0.png", role: "inline", part_id: "rp-0", anchor: "alpha" },
    { id: "sl-1", asset: "s1.png", role: "inline", part_id: "rp-1", anchor: "beta" },
    { id: "sl-3", asset: "s3.png", role: "inline", part_id: "rp-3", anchor: "delta" },
  ],
  art: ["lead.png", "s0.png", "s1.png", "s3.png"],
};
const rangedBook = {
  title: "Ranged Book",
  volumes: ["Volume I"],
  docs: { "ranged-doc": rangedDoc },
};
const rangedState = {
  ...compact,
  orders: [["ranged-doc"]],
  design: { "ranged-doc": { partRange: ["rp-1", "rp-2"] } },
};
const rangedOut = layout(rangedBook, rangedState, 0);
const rangedOps = rangedOut.pages.flatMap((pg) => pg.ops);
const placedParts = new Set(rangedOps.map((o) => o.part_id).filter(Boolean));
const placedNotes = new Set(rangedOps.map((o) => o.note).filter(Boolean));
const placedSlots = new Set(rangedOps.filter((o) => o.asset).map((o) => o.slot));
assert.ok(placedParts.has("rp-1") && placedParts.has("rp-2"), "Included partRange passages must render");
assert.ok(!placedParts.has("rp-0") && !placedParts.has("rp-3"), "Excluded partRange passages must not render");
assert.ok(placedNotes.has("rn-1") && placedNotes.has("rn-2"), "Notes bound to included parts must render");
assert.ok(!placedNotes.has("rn-0") && !placedNotes.has("rn-3"), "Notes bound to excluded parts must not render");
assert.ok(placedSlots.has("lead") && placedSlots.has("sl-1"), "Opener and included inline slot must render");
assert.ok(!placedSlots.has("sl-0") && !placedSlots.has("sl-3"), "Inline slots on excluded parts must not render");
const rangedAudit = audit(rangedBook, rangedState, rangedOut.pages, ["ranged-doc"]);
assert.deepEqual(
  rangedAudit.issues,
  [],
  `partRange audit must produce zero phantom binding-loss diagnostics, got: ${JSON.stringify(rangedAudit.issues)}`,
);

// 2. DP paragraphBreaks + hyphenate with overflowing joinPrev tokens
const narrowHyphenDoc = {
  ...blocks,
  id: "dp-joinprev",
  title: "Overflowing Glue",
  parts: [
    {
      id: "dp-1",
      body:
        "Intro *supercalifragilisticexpialidocious*, then **antidisestablishmentarianism**; " +
        "and *electroencephalographically*! Followed by extraordinary measurements across " +
        "narrow archival columns without dropping or tangling a single token.",
    },
  ],
};
const narrowHyphenPages = compose(narrowHyphenDoc, {
  ...s,
  settings: { w: 260, h: 520, margin: 40 },
  design: {
    "dp-joinprev": {
      columns: 2,
      channel: 12,
      size: 11,
      parts: { "dp-1": { hyphenate: true } },
    },
  },
});
const dpOps = narrowHyphenPages.flatMap((pg) => pg.ops).filter((o) => o.part_id === "dp-1");
assert.ok(dpOps.length > 5, "Expected multiple composed ops for overflowing joinPrev paragraph");
assert.ok(
  dpOps.every((o) => Number.isFinite(o.x) && Number.isFinite(o.y) && Number.isFinite(o.w)),
  "All DP-broken op coordinates must be finite",
);
const joinedDpText = dpOps.map((o) => o.text).join(" ");
for (const token of ["Intro", "measurements", "archival", "token."]) {
  assert.ok(joinedDpText.includes(token), `Missing expected token "${token}" after DP break + hyphenation`);
}

// 3. mountedNotes preserve real container ID and avoid layer's own clip transform
const mountedDoc = {
  ...blocks,
  id: "mount-note-doc",
  parts: [
    { id: "main-p", body: "Main body prose." },
    { id: "callout-p", body: "Mounted archival inscription with glacier seal." },
  ],
  notes: [
    { id: "mn-1", part_id: "callout-p", anchor: "glacier", text: "Mounted note rendered beneath callout." },
  ],
};
const mountedPages = compose(mountedDoc, {
  ...s,
  design: {
    "mount-note-doc": {
      layers: [
        {
          id: "callout-frame",
          page: 0,
          x: 44,
          y: 150,
          w: 170,
          h: 42,
          clip: true,
          angle: 4,
          sourcePart: "callout-p",
        },
      ],
    },
  },
});
const mountedOps = mountedPages.flatMap((pg) => pg.ops);
const mountedTextOps = mountedOps.filter((o) => o.part_id === "callout-p");
const mountedNoteOps = mountedOps.filter((o) => o.note === "mn-1");
assert.ok(mountedTextOps.length > 0, "Expected mounted passage text ops");
assert.ok(mountedNoteOps.length > 0, "Expected mounted note ops");
assert.ok(
  mountedTextOps.every((o) => o.layer === "callout-frame"),
  "Mounted passage ops must keep real container ID (not overwritten by src.id)",
);
assert.ok(
  mountedTextOps.some((o) => (o.transforms || []).some((tr: any) => tr.clip === true)),
  "Mounted passage text should carry container clip transform",
);
assert.ok(
  mountedNoteOps.every((o) => o.layer === "callout-frame"),
  "Mounted note ops must preserve real container ID",
);
assert.ok(
  mountedNoteOps.every((o) => !(o.transforms || []).some((tr: any) => tr.clip === true)),
  "Mounted note ops must not be clipped by the layer's own clip box",
);

// 4. Physical verso parity in spread()
const folioPages = [1, 2, 3, 4].map((folio, idx) => ({ w: 500, h: 700, id: `p${folio}`, index: idx, folio, ops: [], issues: [] }));
assert.deepEqual(spread(folioPages, folioPages[0]).map((pg) => pg.folio), [1]);
assert.deepEqual(spread(folioPages, folioPages[1]).map((pg) => pg.folio), [2, 3]);
assert.deepEqual(spread(folioPages, folioPages[2]).map((pg) => pg.folio), [2, 3]);
assert.deepEqual(spread(folioPages, folioPages[3]).map((pg) => pg.folio), [4]);
// Subset starting on an odd folio (e.g. folio 3): must pair solo [3], never [3, 4] backwards
const oddStartPages = [3, 4, 5].map((folio, idx) => ({ w: 500, h: 700, id: `o${folio}`, index: idx, folio, ops: [], issues: [] }));
assert.deepEqual(
  spread(oddStartPages, oddStartPages[0]).map((pg) => pg.folio),
  [3],
  "Odd starting folio must render as solo recto, not paired backwards with verso",
);
assert.deepEqual(
  spread(oddStartPages, oddStartPages[1]).map((pg) => pg.folio),
  [4, 5],
  "Even folio 4 must pair with facing recto 5",
);

// 5. Multi-volume Index parseDestination() for "I·12" and "II·4"
const mvDocs: Record<string, any> = {};
const mv1: string[] = [];
const mv2: string[] = [];
for (let i = 1; i <= 12; i++) {
  const id = `mv1-${i}`;
  mv1.push(id);
  mvDocs[id] = {
    ...blocks,
    id,
    title: `Vol1 Work ${i}`,
    parts: [{ id: `mv1p-${i}`, body: `Short page ${i}.` }],
    indexTerms: i === 12 ? ["AlphaFolio12"] : [],
  };
}
for (let i = 1; i <= 4; i++) {
  const id = `mv2-${i}`;
  mv2.push(id);
  mvDocs[id] = {
    ...blocks,
    id,
    title: `Vol2 Work ${i}`,
    parts: [{ id: `mv2p-${i}`, body: `Short page ${i}.` }],
    indexTerms: i === 4 ? ["BetaFolio4"] : [],
  };
}
const mvBook = { title: "MultiVol Index", volumes: ["Volume I", "Volume II"], docs: mvDocs };
const mvState = {
  ...state,
  orders: [mv1, mv2],
  volumes: ["Volume I", "Volume II"],
  settings: { index: true, contents: false },
  design: {},
};
const mvVol2 = volumeComposer()(mvBook, mvState, 1);
const mvIdxOps = mvVol2.pages
  .filter((pg) => pg.generated === "Index")
  .flatMap((pg) => pg.ops.filter((o) => o.type === "text" && o.destination));
const alphaOp = mvIdxOps.find((o) => String(o.text || "").includes("I·12"));
const betaOp = mvIdxOps.find((o) => String(o.text || "").includes("II·4"));
assert.ok(alphaOp, "Expected Index locator op containing I·12");
assert.ok(betaOp, "Expected Index locator op containing II·4");
assert.deepEqual(alphaOp.destination, { volume: 0, folio: 12 }, "I·12 must parse to { volume: 0, folio: 12 }");
assert.deepEqual(betaOp.destination, { volume: 1, folio: 4 }, "II·4 must parse to { volume: 1, folio: 4 }");

// 6. plate-inline at d.slots[0] is bound, composed, and passes audit() cleanly
const plateInlineDoc = {
  ...blocks,
  id: "plate-inline-doc",
  title: "Inline Plate Work",
  parts: [
    { id: "pi-1", body: "Opening glacier passage anchoring the inline plate." },
    { id: "pi-2", body: "Continuing prose after the inline plate." },
  ],
  notes: [],
  slots: [
    {
      id: "plate-0",
      asset: "plate.png",
      role: "plate-inline",
      anchor: "glacier",
      caption: "Archival inline plate",
    },
  ],
  art: ["plate.png"],
};
const plateInlineBook = {
  title: "Plate Inline Book",
  volumes: ["Volume I"],
  docs: { "plate-inline-doc": plateInlineDoc },
};
const plateInlineState = {
  ...compact,
  orders: [["plate-inline-doc"]],
  design: {},
};
const boundPlateInline = bindDocument(plateInlineDoc, plateInlineState);
assert.equal(
  boundPlateInline.slots[0].part_id,
  "pi-1",
  "plate-inline at d.slots[0] must bind to matching passage",
);
assert.ok(
  !boundPlateInline.slots[0].unresolved,
  "plate-inline at d.slots[0] must not be marked unresolved",
);
const plateInlineOut = layout(plateInlineBook, plateInlineState, 0);
const plateInlineImages = plateInlineOut.pages
  .flatMap((pg) => pg.ops)
  .filter((o) => o.type === "image");
assert.ok(
  plateInlineImages.some((o) => o.slot === "plate-0" && o.asset === "plate.png"),
  "plate-inline at d.slots[0] must compose as its named inline slot",
);
assert.ok(
  !plateInlineImages.some((o) => o.slot === "lead"),
  "plate-inline at d.slots[0] must not be hijacked as a lead opener image",
);
assert.deepEqual(
  audit(plateInlineBook, plateInlineState, plateInlineOut.pages, ["plate-inline-doc"]).issues,
  [],
  "plate-inline at d.slots[0] must pass audit() with zero Missing pictures binding diagnostics",
);

// 7. Multi-column wide pendingFacing notes overflow onto subsequent page instead of painting past bottom margin
const facingOverflowDoc = {
  ...blocks,
  id: "facing-overflow-doc",
  firstFolio: 2,
  title: "Wide Facing Notes",
  parts: [
    {
      id: "fp-0",
      body: "Verso passage carrying five wide facing notes anchored on alpha, beta, gamma, delta, and epsilon.",
    },
    ...Array.from({ length: 18 }, (_, i) => ({
      id: `fp-${i + 1}`,
      body: `Multi-column prose block ${i + 1} with archival commentary across glacier ridges and coastal measurements.`,
    })),
  ],
  notes: ["alpha", "beta", "gamma", "delta", "epsilon"].map((anchor, idx) => ({
    id: `fn-${idx + 1}`,
    part_id: "fp-0",
    anchor,
    text:
      `Extended facing commentary ${idx + 1}: ` +
      "Archival provenance and field survey annotations. ".repeat(16),
  })),
  slots: [],
  art: [],
};
const facingNotesDesign: Record<string, any> = {};
for (let i = 1; i <= 5; i++) {
  facingNotesDesign[`fn-${i}`] = { mode: "facing", width: 340 };
}
const facingPages = compose(facingOverflowDoc, {
  ...s,
  settings: { w: 504, h: 684, margin: 49 },
  design: {
    "facing-overflow-doc": {
      columns: 2,
      channel: 14,
      notes: facingNotesDesign,
    },
  },
});
const placedFacingIds = new Set(
  facingPages.flatMap((pg) => pg.ops.filter((o) => o.note).map((o) => o.note)),
);
assert.equal(placedFacingIds.size, 5, "All five wide facing notes must be placed");
const facingNotePageIndices = new Set(
  facingPages
    .filter((pg) => pg.ops.some((o) => o.note))
    .map((pg) => pg.index),
);
assert.ok(
  facingNotePageIndices.size >= 2,
  `Wide pendingFacing notes must overflow onto a subsequent page (found on pages ${[...facingNotePageIndices].join(", ")})`,
);
assert.ok(
  !facingPages.flatMap((pg) => pg.issues).some((msg) => /outside trim/i.test(msg)),
  `Overflowing pendingFacing notes must not emit Outside trim diagnostics, got: ${JSON.stringify(facingPages.flatMap((pg) => pg.issues))}`,
);
for (const pg of facingPages) {
  const noteBoxes = pg.ops.filter((o) => o.note && o.type === "box" && o.w > 2);
  for (const nb of noteBoxes) {
    assert.ok(
      nb.y + nb.h <= pg.h - 49 + 0.5,
      `Facing note ${nb.note} on page ${pg.index} painted past bottom margin (${nb.y + nb.h} > ${pg.h - 49})`,
    );
  }
  const wideBoxes = noteBoxes.filter((o) => o.w > 200);
  const col2Ops = pg.ops.filter((o) => o.column === 1 && o.type === "text");
  if (wideBoxes.length && col2Ops.length) {
    const wideBottom = Math.max(...wideBoxes.map((o) => o.y + o.h));
    const col2Top = Math.min(...col2Ops.map((o) => o.y - o.size));
    assert.ok(
      col2Top >= wideBottom - 1,
      `Column 2 text must start below wide facing notes (${col2Top} < ${wideBottom})`,
    );
  }
}

console.log(
  "Pass-3 regressions passed: partRange audit, DP joinPrev+hyphenate, mountedNotes, spread parity, multi-volume Index destinations, plate-inline slot[0], multi-col pendingFacing overflow",
);

// 8. Continuous section combining (separate Yarnomancy works combined in print via sectionStyles)
const eraPart1 = {
  ...blocks,
  id: "era-p1",
  title: "Part 1 · The Thaw",
  kind: "Era Narrative",
  group: "Era Narrative · Thaw",
  parts: [{ id: "ep1-a", body: "Opening chronicle passage from the first separate work." }],
  notes: [],
  slots: [],
  art: [],
};
const eraPart2 = {
  ...blocks,
  id: "era-p2",
  title: "Part 2 · The Thaw",
  kind: "Era Narrative",
  group: "Era Narrative · Thaw",
  parts: [{ id: "ep2-a", body: "Second chronicle passage flowing seamlessly after part one." }],
  notes: [],
  slots: [],
  art: [],
};
const combinedBook = {
  title: "Chronicles",
  volumes: ["Volume I"],
  docs: { "era-p1": eraPart1, "era-p2": eraPart2 },
};
const combinedState = {
  settings: {
    sectionStyles: {
      "Era Narrative · Thaw": {
        start: "continuous",
        sectionBreak: "ornament",
        separation: 14,
      },
    },
    runningHeader: {
      preset: "book-and-chapter",
      versoLeft: "{book}",
      rectoRight: "{section} · {folioRoman}",
      rule: true,
      uppercase: true,
    },
    runningFooter: {
      preset: "outer-folio",
      versoLeft: "{folio}",
      rectoRight: "{folio}",
      rule: false,
      folioStyle: "arabic",
    },
  },
  templates: {},
  design: {
    "era-p1": { headerStyle: "centered", titleOffsetY: 24 },
  },
  orders: [["era-p1", "era-p2"]],
  volumes: ["Volume I"],
};
const combinedOut = layout(combinedBook, combinedState, 0);
assert.equal(
  combinedOut.pages.length,
  1,
  `Combined section works should share 1 physical page, got ${combinedOut.pages.length}`,
);
assert.ok(
  combinedOut.pages[0].owners?.["era-p1"] === 0 && combinedOut.pages[0].owners?.["era-p2"] === 0,
  "Both separate Era Narrative works must be owners of the combined page",
);
assert.ok(
  !combinedOut.pages[0].ops.some((o: any) => o.owner === "era-p2" && o.part === "title"),
  "sectionBreak: ornament must suppress repetitive chapter header on joined part 2",
);
// Verify running header/footer token evaluation on recto folio 1
const rectoHeader = combinedOut.pages[0].ops.find((o: any) => o.runningRole === "header");
assert.ok(
  rectoHeader && rectoHeader.text.includes("ERA NARRATIVE · THAW") && rectoHeader.text.includes("I"),
  `Expected recto running header token interpolation, got ${JSON.stringify(rectoHeader)}`,
);
const rectoFooter = combinedOut.pages[0].ops.find((o: any) => o.runningRole === "footer");
assert.ok(
  rectoFooter && rectoFooter.text === "1" && rectoFooter.x > 400,
  `Expected outer-folio recto footer on right edge, got ${JSON.stringify(rectoFooter)}`,
);

// 9. Container fill vs textColor & disappearing-text safety (narrow columns + out-of-range mounted layer)
const safeDoc = {
  ...blocks,
  id: "safe-doc",
  title: "Safety Check",
  parts: [
    { id: "sp-1", body: "Mounted passage that must never vanish even if layer page is out of range." },
    { id: "sp-2", body: "Regular prose that must survive extreme column count without throwing." },
  ],
  notes: [],
  slots: [],
  art: [],
};
const safePages = compose(safeDoc, {
  ...s,
  settings: { w: 504, h: 684, margin: 49 },
  design: {
    "safe-doc": {
      columns: 6,
      channel: 30,
      layers: [
        {
          id: "l-fill",
          page: 99,
          x: 60,
          y: 220,
          w: 180,
          h: 60,
          sourcePart: "sp-1",
          fill: "#ede7d9",
          textColor: "#253235",
          size: 11,
        },
        {
          id: "l-dup",
          page: 0,
          x: 60,
          y: 300,
          w: 180,
          h: 60,
          sourcePart: "sp-1",
          size: 11,
        },
      ],
    },
  },
});
assert.ok(safePages.length >= 1, "Extreme columns & duplicate/out-of-range layers must not throw");
const fillBox = safePages
  .flatMap((pg) => pg.ops)
  .find((o: any) => o.layer === "l-fill" && o.type === "box" && o.color === "#ede7d9");
const fillText = safePages
  .flatMap((pg) => pg.ops)
  .find((o: any) => o.layer === "l-fill" && o.type === "text" && o.color === "#253235");
assert.ok(fillBox && fillText, "Text container fill must render box background AND legible textColor");
assert.ok(
  safePages.flatMap((pg) => pg.ops).some((o: any) => o.part_id === "sp-2"),
  "Prose must still render under narrow column measures",
);
console.log(
  "Production polish regressions passed: continuous section combining, chapter/running header+footer templates, fill vs textColor, narrow-column & orphan-layer safety",
);

// 10. Custom Templates, Custom Backgrounds (gradient + wash + double border), Custom Chapter Header & Running Header/Footer via section master cascade
const customMasterBook = {
  title: "The Ice Remembers",
  volumes: ["Volume I"],
  docs: {
    "cm-1": {
      ...blocks,
      id: "cm-1",
      title: "Part One",
      kind: "Era Narrative",
      group: "Era Narrative · Thaw",
      parts: [{ id: "cm-p1", body: "Custom master page prose rendered over gradient background and double border." }],
      notes: [],
      slots: [],
      art: [],
    },
  },
};
const customMasterState = {
  settings: {
    backgrounds: {
      "Frost Parchment": {
        mode: "gradient",
        color: "#eef3f7",
        gradientTo: "#d7e2ec",
        wash: "#ffffff",
        washOpacity: 0.3,
        border: "double",
        borderColor: "#335577",
        borderWidth: 1,
        borderInset: 20,
        print: true,
      },
    },
    chapterHeaders: {
      "Ice Banner": {
        enabled: true,
        showKind: true,
        kindPosition: "above",
        titleAlign: "center",
        titleColor: "#1a2b3c",
        topRule: true,
        bottomRule: true,
        ruleColor: "#335577",
        ornament: "✦",
        bannerColor: "#dbe7f0",
        bannerOpacity: 0.4,
      },
    },
    runningHeaders: {
      "Chronicle Head": {
        preset: "custom",
        versoLeft: "{book}",
        rectoRight: "{section} · {folioRoman}",
        rule: true,
        ruleColor: "#335577",
        color: "#1a2b3c",
        size: 8,
        uppercase: true,
      },
    },
    runningFooters: {
      "Outer Roman": {
        preset: "custom",
        versoLeft: "{folioRoman}",
        rectoRight: "{folioRoman}",
        rule: false,
        folioStyle: "roman",
        size: 9,
        color: "#335577",
      },
    },
    sectionStyles: {
      "Era Narrative · Thaw": {
        template: "Thaw Master",
      },
    },
  },
  templates: {
    "Thaw Master": {
      backgroundTemplate: "Frost Parchment",
      chapterHeaderTemplate: "Ice Banner",
      runningHeaderTemplate: "Chronicle Head",
      runningFooterTemplate: "Outer Roman",
    },
  },
  design: {},
  orders: [["cm-1"]],
  volumes: ["Volume I"],
};
const customOut = layout(customMasterBook, customMasterState, 0);
const cmOps = customOut.pages[0].ops;
assert.ok(
  cmOps.some((o: any) => o.type === "box" && o.color === "#eef3f7" && o.gradient === "#d7e2ec" && !o.proofOnly),
  "Custom gradient background from section master template must emit printed gradient box",
);
assert.ok(
  cmOps.some((o: any) => o.type === "box" && o.color === "#ffffff" && Math.abs((o.opacity ?? 0) - 0.3) < 0.01),
  "Custom background readability wash overlay must be emitted",
);
assert.ok(
  cmOps.filter((o: any) => o.type === "box" && o.color === "#335577" && o.furniture).length >= 8,
  "Double page border must emit outer and inner border rules (8 segments)",
);
assert.ok(
  cmOps.some((o: any) => o.type === "box" && o.color === "#dbe7f0"),
  "Custom chapter header banner must emit tinted banner box",
);
assert.ok(
  cmOps.some((o: any) => o.type === "text" && o.text === "✦"),
  "Custom chapter header ornament must render",
);
assert.ok(
  cmOps.some((o: any) => o.runningRole === "header" && o.color === "#1a2b3c" && o.text.includes("ERA NARRATIVE · THAW")),
  "Custom running header template must render with custom color and tokens",
);
assert.ok(
  cmOps.some((o: any) => o.runningRole === "footer" && o.text === "I" && o.color === "#335577"),
  "Custom running footer template must render Roman folio with custom color",
);
console.log("Custom Templates, Backgrounds, Chapter Headers & Running Headers/Footers cascade passed");
