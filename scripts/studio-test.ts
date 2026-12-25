// Run against a separate, disposable local instance. No fixtures touch disk.
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";

const base = "http://127.0.0.1:3610";
if (process.env.PRESS_DISPOSABLE !== "1")
  throw Error(
    "Use a disposable local database. Set PRESS_DISPOSABLE=1 for this test.",
  );
let publication: string | undefined;
async function call(name: string, params: Record<string, unknown> = {}) {
  const r = await fetch(base + "/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: uuid(),
      jsonrpc: "2.0",
      method: "tools/call",
      params: { name, arguments: { publication, ...params } },
    }),
  });
  const result = (await r.json()).result;
  if (result.isError) throw Error(result.content[0].text);
  return JSON.parse(result.content[0].text);
}
const ids = [uuid(), uuid(), uuid()];
const id = ids[0],
  part = uuid(),
  note = uuid(),
  comment = uuid();
const docs = Object.fromEntries(
  ids.map((k) => [k, { title: k.slice(0, 5), parts: [{ id: part, body: k }] }]),
);
publication = (
  await call("create_publication", {
    package: { sha: uuid(), title: uuid(), docs, orders: [ids] },
  })
).publication;
const { alternative } = await call("create_alternative", {
  expected: 0,
  label: uuid(),
});
await call("edit_alternative", {
  alternative,
  expected: 1,
  changes: ids.map((id) => ({ id, patch: { start: "continuous" } })),
});
const impact = await call("layout_impact", { alternative, expected: 2 });
assert.deepEqual(impact.before, [3]);
assert.deepEqual(impact.after, [1]);
assert.equal((await call("read_layout", { id })).total, 3);
assert.equal((await call("read_layout", { id, alternative })).total, 1);
const thread = await call("comment_on_layout", {
  id,
  body: comment,
  target: { part },
});
// Comments live in pw_threads and must not needlessly bump layout revision.
assert.equal(thread.revision, 2);
await call("accept_alternative", { expected: 2, alternative });
await call("undo_layout", { expected: 3 });
assert.equal((await call("read_layout", { id })).total, 3);
await call("redo_layout", { expected: 4 });
assert.equal((await call("read_layout", { id })).total, 1);
const current = (await call("read_review_findings", { status: "open" }))[0];
assert.equal(current.finding, thread.finding);
assert.ok(current.originalProof.startsWith("/proofs/"));
const reply = { finding: thread.finding, body: uuid(), last: current.last };
const ready = await call("reply_to_finding", { ...reply, status: "ready" });
const reopened = await call("reply_to_finding", {
  ...reply,
  last: ready.last,
  status: "open",
});
await assert.rejects(
  call("reply_to_finding", { ...reply, last: ready.last, status: "resolved" }),
  /New reply/,
);
await call("reply_to_finding", {
  ...reply,
  last: reopened.last,
  status: "resolved",
});
console.log(
  "Alternative, physical sharing, undo, redo and stale reply guard passed",
);

const art = Array.from({ length: 5 }, () => uuid());
const testDoc = {
  ...docs[id],
  art,
  notes: [{ id: note, text: uuid(), anchor: id }],
};
publication = (
  await call("create_publication", {
    package: {
      sha: uuid(),
      title: uuid(),
      docs: { [id]: testDoc },
      orders: [[id]],
    },
  })
).publication;
for (const [i, name] of art.entries()) {
  const canvas = createCanvas(40, 40),
    ctx = canvas.getContext("2d");
  ctx.fillRect(0, 0, 32 + i, 40);
  const r = await fetch(base + "/media/" + publication + "/art/" + name, {
    method: "PUT",
    headers: { "Content-Type": "image/png" },
    body: new Uint8Array(canvas.toBuffer("image/png")),
  });
  assert.equal(r.status, 201);
}
const patch = (expected: number, patch: any) =>
  call("apply_change_set", { expected, changes: [{ id, patch }] });
await patch(0, {
  noteMode: "overlay",
  slotFrames: { lead: { [art[0]]: { zoom: 1.8, x: 0.2 } } },
});
for (const [i, image] of [...art.slice(1), art[0]].entries())
  await patch(i + 1, { image });
const layout = await call("read_layout", { id });
assert.equal(
  layout.page.ops.find((o: any) => o.slot === "lead").grade.zoom,
  1.8,
);
assert.ok(layout.page.ops.some((o: any) => o.note === note));
await patch(6, { locked: true });
await assert.rejects(
  call("apply_change_set", {
    expected: 7,
    settings: { volumeStyles: { "0": { size: 17 } } },
  }),
  /locked/,
);
const output = await call("export_edition", { id, format: "pdf" });
assert.equal(output.coverage.notes.placed, 1);
assert.equal(output.coverage.pictures.placed, 1);
const file = await fetch(base + output.url);
assert.equal(
  Buffer.from(await file.arrayBuffer())
    .subarray(0, 4)
    .toString(),
  "%PDF",
);
console.log(
  "Five candidates, per-asset crop, overlay, inheritance lock and proof PDF passed",
);
publication = (
  await call("create_publication", {
    package: { sha: uuid(), title: uuid(), docs, orders: [ids] },
  })
).publication;
const req = {
  expected: 0,
  operationKey: uuid(),
  templates: { compact: { size: 9 }, large: { size: 18 } },
};
assert.deepEqual(
  await call("define_template", req),
  await call("define_template", req),
);
await assert.rejects(
  call("define_template", { ...req, templates: {} }),
  /key reused/,
);
assert.equal(
  (await call("rank_templates", { id, assets: ["compact", "large"] })).rankings
    .length,
  2,
);
await call("configure_edition", {
  expected: 1,
  settings: { covers: { 0: { spine: 15, spot: "Foil Gold" } } },
});
const mask = await call("export_edition", {
  volume: 0,
  component: "mask",
  format: "pdf",
});
const bytes = Buffer.from(await (await fetch(base + mask.url)).arrayBuffer());
assert.match(bytes.toString("latin1"), /\/Separation/);
assert.match(bytes.toString("latin1"), /\/OP true/);
await call("comment_on_layout", { id, body: comment });
const all = await call("read_review_findings", {
  publication: undefined,
  volume: 0,
});
assert.ok(all.some((v: any) => v.publication === publication && v.id === id));
console.log("Idempotent edits, ranking, spot plate and global inbox passed");
const zip = (await import("jszip")).default;
const pkg = await call("export_edition", { format: "handoff", volume: 0 });
const archive = await zip.loadAsync(
  await (await fetch(base + pkg.url)).arrayBuffer(),
);
assert.ok(archive.file("Reference.pdf"));
assert.ok(
  (
    await zip.loadAsync(await archive.file("Layout.idml")!.async("nodebuffer"))
  ).file("MasterSpreads/MasterSpread_master.xml"),
);
await assert.rejects(
  call("freeze_release", { expected: 2, label: uuid(), body: uuid(), ids: [] }),
  /Missing PDF/,
);
const dest = uuid();
await call("comment_on_layout", {
  id,
  body: uuid(),
  target: { part, quote: id },
});
const updated = {
  ...docs,
  [id]: {
    title: id,
    parts: [{ id: dest, body: id }],
    lineage: [{ from: part, to: dest }],
  },
};
const refresh = await call("refresh_package", {
  expected: 2,
  preview: false,
  package: { sha: uuid(), title: uuid(), docs: updated, orders: [ids] },
});
assert.equal(refresh.migrations[0].to, dest);
const reanchored = (await call("read_review_findings", { id }))[0];
assert.equal(reanchored.currentTarget.part, dest);
assert.equal(reanchored.target.part, part);
console.log("Handoff, release guard and explicit source lineage passed");
const preview = await call("refresh_package", {
  expected: 3,
  preview: true,
  package: { sha: uuid(), title: uuid(), docs: updated, orders: [ids] },
});
assert.ok(preview.impact?.after[0] > 0, preview.impactError);
const jobReq = { expected: 3, operationKey: uuid(), volume: 0, format: "pdf" };
const queued = await call("queue_export", jobReq);
assert.equal((await call("queue_export", jobReq)).job, queued.job);
assert.equal((await call("studio")).revision, 3);
console.log("Refresh composition preview and job deduplication passed");
if (process.env.PRESS_TEST_GS === "1") {
  const keys = [uuid(), uuid()];
  const packageData = {
    sha: uuid(),
    title: "Proof",
    docs: Object.fromEntries(
      keys.map((k) => [
        k,
        { title: "Sheet", parts: [{ id: uuid(), body: "A short proof." }] },
      ]),
    ),
    orders: keys.map((k) => [k]),
  };
  publication = (await call("create_publication", { package: packageData }))
    .publication;
  await call("configure_edition", { expected: 0, settings: { inkLimit: 400 } });
  const jobs = [];
  for (const [volume, format] of ["x4", "x1a"].entries()) {
    jobs.push(
      (await call("queue_export", { volume, format, expected: 1 })).job,
    );
  }
  let ready = false;
  for (let tries = 0; tries < 120 && !ready; tries++) {
    const rows = await call("read_jobs");
    for (const row of rows)
      assert.notEqual(row.status, "failed", row.result?.error);
    ready =
      rows.length === 2 && rows.every((r: any) => r.status === "complete");
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.ok(ready);
  for (const action of ["color", "gray", "proof", "separations"]) {
    const r = await call("inspect_output", { job: jobs[0], page: 0, action });
    assert.ok(r.files.length >= (action === "separations" ? 4 : 1));
  }
  const release = await call("freeze_release", {
    expected: 1,
    ids: jobs,
    label: "Synthetic",
    body: "Integration test only",
  });
  const state = await call("read_edition");
  assert.equal(state.releases[release.release].outputs.length, 2);
  assert.ok(state.releases[release.release].outputs[0].ink.peak > 0);
  console.log(
    "Both PDF/X jobs, actual PDF rasters, process separations and release receipt passed",
  );
}
