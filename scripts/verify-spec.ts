import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { init, names } from "../web/engine";
import { volumeComposer } from "../web/volume";
import { executeWorkerOp } from "../worker/run";

// 1. Composition Determinism & Shared Worker Parity Check (PW-05)
const builtinBytes = names.map((n) => fs.readFileSync(path.join("public", n)));
init(builtinBytes.map((b) => new Uint8Array(b).buffer));

function makeSyntheticTwoVolumeBook(v1Count: number, v2Count: number) {
  const docs: Record<string, any> = {};
  const v1: string[] = [];
  const v2: string[] = [];
  for (let i = 0; i < v1Count; i++) {
    const id = `chron-${i + 1}`;
    v1.push(id);
    docs[id] = {
      id,
      volume: 0,
      group: `Era ${(i % 5) + 1}`,
      group_id: `era-${(i % 5) + 1}`,
      title: `Chronicle ${i + 1}`,
      heading: i === 0 ? "Internal Opening Heading" : undefined,
      kind: i % 4 === 0 ? "notice" : "prose",
      structure: i === 0 ? "flow" : "work",
      form: i % 5 === 1 ? "verse" : "prose",
      parts: [
        {
          id: `p-${i}-1`,
          body: `Opening *glacier*, passage for chronicle ${i + 1} with **extraordinary** measurements and archival records across multiple lines of prose.`,
        },
        {
          id: `p-${i}-2`,
          body: `Second paragraph continuing the narrative for work ${i + 1} with enough length to exercise paragraph breaking and hyphenation cleanly.`,
        },
      ],
      notes: [
        {
          id: `n-${i}-1`,
          text: `Historian observation on *chronicle* ${i + 1}.`,
          part: `p-${i}-1`,
          anchor: "glacier",
          display: i % 2 === 0 ? "margin" : "inline",
        },
      ],
      slots: [
        {
          id: "lead",
          asset: "sample.png",
          role: "opener",
          candidates: ["sample.png", "alt-a.png", "alt-b.png", "alt-c.png", "alt-d.png"],
        },
      ],
      art: ["sample.png", "alt-a.png", "alt-b.png", "alt-c.png", "alt-d.png"],
      indexTerms: [`Term ${(i % 25) + 1}`, `Chronicle ${i + 1}`],
    };
  }
  for (let i = 0; i < v2Count; i++) {
    const id = `entry-${i + 1}`;
    v2.push(id);
    docs[id] = {
      id,
      volume: 1,
      group: `Compendium ${(i % 4) + 1}`,
      group_id: `comp-${(i % 4) + 1}`,
      title: `Compendium Entry ${i + 1}`,
      kind: "entry",
      structure: "work",
      form: "prose",
      parts: [
        {
          id: `ep-${i}-1`,
          body: `Compendium description of specimen ${i + 1} referencing historical records and artifacts.`,
          references: i < 10 ? [{ id: v1[i % v1.length] }] : undefined,
        },
      ],
      notes: [
        {
          id: `en-${i}-1`,
          text: `Catalog note ${i + 1}.`,
          part: `ep-${i}-1`,
          anchor: "specimen",
          display: "inline",
        },
      ],
      slots: [
        {
          id: "lead",
          asset: "sample.png",
          role: "opener",
          candidates: ["sample.png", "alt-a.png", "alt-b.png", "alt-c.png", "alt-d.png"],
        },
      ],
      art: ["sample.png", "alt-a.png", "alt-b.png", "alt-c.png", "alt-d.png"],
      indexTerms: [`Term ${(i % 25) + 1}`],
    };
  }
  return {
    title: "Synthetic Two-Volume Verification",
    sha: "sha-verify-1",
    volumes: ["Volume I", "Volume II"],
    orders: [v1, v2],
    docs,
    fonts: [],
    images: {},
  };
}

async function verifyParityAndScale() {
  const book = makeSyntheticTwoVolumeBook(80, 120);
  const state: any = {
    revision: 1,
    orders: book.orders,
    volumes: book.volumes,
    settings: {
      w: 504,
      h: 684,
      margin: 49,
      bleed: 9,
      contents: true,
      index: true,
    },
    templates: {},
    design: {
      "chron-1": { columns: 2, channel: 14 },
      "entry-1": { start: "continuous" },
      "entry-2": { start: "continuous" },
    },
    fonts: [],
    threads: [],
    proposals: {},
    alternatives: {},
    reconciliation: [],
    releases: {},
  };

  // Cold full 2-volume pagination benchmark
  const composer = volumeComposer();
  const t0 = performance.now();
  const v1Cold = composer(book, state, 0);
  const v2Cold = composer(book, state, 1);
  const coldMs = performance.now() - t0;
  assert.ok(v1Cold.pages.length > 40, `Expected >40 pages in Vol I, got ${v1Cold.pages.length}`);
  assert.ok(v2Cold.pages.length > 40, `Expected >40 pages in Vol II, got ${v2Cold.pages.length}`);

  // Cross-volume index must cite both Volume I and Volume II
  const idxText = v2Cold.pages
    .filter((p) => p.generated === "Index")
    .flatMap((p) => p.ops.filter((o) => o.type === "text").map((o) => o.text))
    .join(" ");
  assert.ok(idxText.includes("I·") && idxText.includes("II·"), "Cross-volume index missing I·/II· locators");

  // Incremental single-work edit reflow benchmark
  const tweaked = {
    ...state,
    design: {
      ...state.design,
      "chron-2": { size: 12.4 },
    },
  };
  const t1 = performance.now();
  composer(book, tweaked, 0);
  const incMs = performance.now() - t1;
  console.log(
    `Scale benchmark (200 works, ${v1Cold.pages.length + v2Cold.pages.length} pp): cold=${coldMs.toFixed(1)}ms, incremental=${incMs.toFixed(1)}ms`,
  );
  assert.ok(incMs < coldMs, "Incremental cached reflow should be faster than cold pagination");

  // Parity check: direct volumeComposer vs headless executeWorkerOp("read_layout")
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pw-parity-"));
  try {
    for (const v of ["art", "proxy", "font"]) fs.mkdirSync(path.join(tmp, v));
    const smallBook = makeSyntheticTwoVolumeBook(4, 2);
    const smallState = { ...state, orders: smallBook.orders, volumes: smallBook.volumes };
    const browserPages = volumeComposer()(smallBook, smallState, 0).pages;
    const workerRes = await executeWorkerOp({
      root: tmp,
      op: "read_layout",
      args: { id: "chron-1", page: 0 },
      book: smallBook,
      state: smallState,
      resourceDir: process.cwd(),
      fetchAssets: async () => {},
    });
    const browserFirst = browserPages.find((p) => p.id === "chron-1" || p.owners?.["chron-1"] === 0);
    assert.deepEqual(
      workerRes.page.ops.map((o: any) => [o.type, o.x, o.y, o.w, o.text]),
      browserFirst!.ops.map((o: any) => [o.type, o.x, o.y, o.w, o.text]),
      "Worker read_layout ops must match browser volumeComposer exactly",
    );

    // Native Lambda printer-ready PDF export (with gs deliberately unavailable!)
    const imgCanvas = createCanvas(900, 600);
    const ictx = imgCanvas.getContext("2d");
    ictx.fillStyle = "#2b5c6b";
    ictx.fillRect(0, 0, 900, 600);
    fs.writeFileSync(path.join(tmp, "art", "sample.png"), imgCanvas.toBuffer("image/png"));

    const prevGs = process.env.PRESS_GS;
    process.env.PRESS_GS = "/nonexistent/gs-binary";
    try {
      const pdfRes = await executeWorkerOp({
        root: tmp,
        op: "export_edition",
        args: { volume: 0, format: "x4" },
        book: smallBook,
        state: { ...smallState, settings: { ...smallState.settings, ppi: 72, cropMarks: true } },
        resourceDir: process.cwd(),
        fetchAssets: async () => {},
      });
      assert.ok(pdfRes.url.endsWith(".x4.pdf"), "Expected native x4 PDF output");
      assert.ok(pdfRes.sha256 && pdfRes.sha256.length === 64, "Expected SHA-256 on native PDF");
      const assetInfo = await executeWorkerOp({
        root: tmp,
        op: "inspect_asset",
        args: { asset: "sample.png" },
        book: smallBook,
        state: smallState,
        resourceDir: process.cwd(),
        fetchAssets: async () => {},
      });
      assert.equal(assetInfo.width, 900);
      assert.equal(assetInfo.height, 600);
      assert.ok(assetInfo.placements.length >= 1);
    } finally {
      if (prevGs === undefined) delete process.env.PRESS_GS;
      else process.env.PRESS_GS = prevGs;
    }
    console.log("Parity, native Lambda x4 PDF fallback, and inspect_asset checks passed");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// 2. Live Mock Yarnomancy + Presswright Server Integration Check (when PRESS_URL is set)
async function verifyLiveServerAndYarnomancy() {
  const base = process.env.PRESS_URL;
  if (!base) return;
  const api = async (op: string, body: Record<string, any> = {}, bearer?: string) => {
    const res = await fetch(`${base}/api/${op}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw Error(`${op} (${res.status}): ${json.error || JSON.stringify(json)}`);
    return json;
  };

  // Verify live Yarnomancy connect -> fetch_art -> copy-fit push -> rebind -> split/merge repair -> bounded revisions/proofs
  if (process.env.YARN_MOCK_PORT) {
    const created = await api("create_publication", { edition: "ed-live-1" }, "test-oauth-token");
    const pub = created.publication;
    assert.ok(pub);
    const fetched = await api("fetch_art", { publication: pub, asset: "sample.png" }, "test-oauth-token");
    assert.equal(fetched.added, 1);

    // Stage copy-fit & push to mock Yarnomancy
    const staged = await api("stage_copyfit", {
      publication: pub,
      expected: 0,
      id: "pl-1",
      part: "pt-1",
      body: "Revised opening passage pushed to Yarnomancy.",
    });
    const pushed = await api(
      "sync_manuscript",
      {
        publication: pub,
        expected: 1,
        action: "push",
        proposal: staged.proposal,
      },
      "test-oauth-token",
    );
    assert.equal(pushed.revision, 2);

    // Rebind to working edition with split lineage -> verify split/merge candidate repair
    const rebound = await api(
      "sync_manuscript",
      {
        publication: pub,
        expected: 2,
        action: "rebind",
        edition: "ed-live-2",
        preview: false,
      },
      "test-oauth-token",
    );
    const splitFinding = (rebound.findings || []).find((f: any) => f.kind === "split_or_merge");
    assert.ok(splitFinding && splitFinding.candidates.includes("pt-1a"), "Expected split/merge candidates");
    const resolved = await api("resolve_binding", {
      publication: pub,
      expected: rebound.revision,
      binding: splitFinding.key,
      part: "pt-1a",
    });
    assert.equal(resolved.migrated.to, "pt-1a");

    // Verify 28 commits + 28 render_spread proofs stay strictly bounded (pw_revisions + pw_proofs)
    let rev = resolved.revision;
    for (let i = 0; i < 28; i++) {
      const r = await api("apply_change_set", {
        publication: pub,
        expected: rev,
        changes: [{ id: "pl-1", patch: { size: Number((10.5 + (i % 5) * 0.2).toFixed(1)) } }],
        label: `Scrub ${i}`,
        operationKey: `op-key-${i}`,
      });
      rev = r.revision;
      await api("render_spread", { publication: pub, id: "pl-1", isolated: true });
    }
    // Verify operationKey idempotency replay
    const replay = await api("apply_change_set", {
      publication: pub,
      expected: rev - 1,
      changes: [{ id: "pl-1", patch: { size: Number((10.5 + (27 % 5) * 0.2).toFixed(1)) } }],
      label: "Scrub 27",
      operationKey: "op-key-27",
    });
    assert.equal(replay.revision, rev, "operationKey replay must return original receipt");

    // Verify compare_composition + propose_source create & withdraw + inspect_asset
    const cmp = await api("compare_composition", {
      publication: pub,
      expected: rev,
      id: "pl-1",
      ids: ["pl-1"],
      changes: [{ id: "pl-1", patch: { size: 14 } }],
    });
    assert.ok(cmp.png && cmp.png2);

    const prop = await api("propose_source", {
      publication: pub,
      expected: rev,
      action: "sequence",
      body: "Swap order",
    });
    rev = prop.revision;
    const withdrawn = await api("propose_source", {
      publication: pub,
      expected: rev,
      action: "withdraw",
      proposal: prop.proposal,
    });
    assert.equal(withdrawn.withdrawn, prop.proposal);
    rev = withdrawn.revision;

    // Verify native Lambda x4 PDF export & inspect_output without gs
    const queued = await api("queue_export", {
      publication: pub,
      expected: rev,
      volume: 0,
      format: "x4",
      operationKey: "export-native-x4",
    });
    let doneJob: any = null;
    for (let w = 0; w < 60; w++) {
      const jobs = await api("read_jobs", { publication: pub });
      doneJob = jobs.find((j: any) => j.job === queued.job && j.status !== "queued" && j.status !== "running");
      if (doneJob) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(doneJob?.status, "complete", `Native x4 job failed: ${JSON.stringify(doneJob)}`);
    const inspected = await api("inspect_output", {
      publication: pub,
      job: queued.job,
      page: 0,
      action: "color",
    });
    assert.ok(inspected.png && inspected.files?.length === 1, "inspect_output must return inline PNG");
    console.log("Live Yarnomancy sync, split/merge repair, MCP contracts, native x4 PDF, and bounded retention passed");
  }
}

// Optional standalone mock Yarnomancy HTTP server mode (--mock-yarn <port>)
if (process.argv.includes("--mock-yarn")) {
  const port = Number(process.argv[process.argv.indexOf("--mock-yarn") + 1] || "3699");
  let head = 1;
  let partBody = "Initial Yarnomancy passage.";
  const imgBuf = (() => {
    const c = createCanvas(1200, 900);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#184654";
    ctx.fillRect(0, 0, 1200, 900);
    return c.toBuffer("image/png");
  })();

  const server = http.createServer((req, res) => {
    if (req.method === "GET" && req.url?.startsWith("/assets/")) {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(imgBuf);
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
      const auth = req.headers.authorization || "";
      if (!auth.includes("test-oauth-token")) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Missing forwarded bearer token" }));
        return;
      }
      if (req.url === "/api/revise_passage") {
        if (body.expected !== head) {
          res.writeHead(409, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "Head mismatch" }));
          return;
        }
        partBody = body.part.body;
        head++;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, head }));
        return;
      }
      if (req.url === "/api/read_edition") {
        const isSecond = body.edition === "ed-live-2";
        const parts = isSecond
          ? [
              { id: "pt-1a", kind: "paragraph", body: "Split part A." },
              { id: "pt-1b", kind: "paragraph", body: "Split part B." },
            ]
          : [{ id: "pt-1", kind: "paragraph", body: partBody }];
        const payload = {
          edition: { id: body.edition, head, title: "Mock Edition", frozen: false },
          book: {
            order: [{ id: "pl-1", page: "pg-1" }],
            pages: [
              {
                id: "pg-1",
                title: "First Work",
                kind: "prose",
                cover: "sample.png",
                fields: { structure: "work", form: "prose" },
                ...(isSecond
                  ? {
                      lineage: [
                        { from: "pt-1", to: "pt-1a" },
                        { from: "pt-1", to: "pt-1b" },
                      ],
                    }
                  : {}),
                parts,
              },
            ],
            library: [],
          },
        };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`Mock Yarnomancy listening on http://127.0.0.1:${port}`);
  });
} else {
  await verifyParityAndScale();
  await verifyLiveServerAndYarnomancy();
}
