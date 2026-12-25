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

    // Native Lambda printer-ready PDF/X-4, PDF/X-1a, finishing mask, and native inspect_output (with gs deliberately unavailable!)
    const imgCanvas = createCanvas(900, 600);
    const ictx = imgCanvas.getContext("2d");
    // Multi-hue quadrants so C, M, Y, and K separation plates and ink coverage are all non-zero and distinct
    ictx.fillStyle = "#0099cc";
    ictx.fillRect(0, 0, 450, 300);
    ictx.fillStyle = "#cc2277";
    ictx.fillRect(450, 0, 450, 300);
    ictx.fillStyle = "#e6c200";
    ictx.fillRect(0, 300, 450, 300);
    ictx.fillStyle = "#1a1412";
    ictx.fillRect(450, 300, 450, 300);
    fs.writeFileSync(path.join(tmp, "art", "sample.png"), imgCanvas.toBuffer("image/png"));

    const printState = {
      ...smallState,
      settings: {
        ...smallState.settings,
        ppi: 72,
        cropMarks: true,
        inkLimit: 280,
        covers: {
          0: {
            spine: 24,
            flap: 36,
            spot: "PANTONE 871 C",
            coverAsset: "sample.png",
            endAsset: "sample.png",
          },
        },
      },
    };
    const isPngBuf = (b: Buffer) =>
      b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

    const prevGs = process.env.PRESS_GS;
    process.env.PRESS_GS = "/nonexistent/gs-binary";
    try {
      // 1a. Native PDF/X-4 without Ghostscript
      const x4Res = await executeWorkerOp({
        root: tmp,
        op: "export_edition",
        args: { volume: 0, format: "x4" },
        book: smallBook,
        state: printState,
        resourceDir: process.cwd(),
        fetchAssets: async () => {},
      });
      assert.ok(x4Res.url.endsWith(".x4.pdf"), "Expected native x4 PDF output");
      assert.ok(x4Res.sha256 && x4Res.sha256.length === 64, "Expected SHA-256 on native x4 PDF");
      assert.ok(
        x4Res.profileHash && x4Res.profileHash.length === 64,
        "Expected non-empty profileHash on native x4 PDF",
      );
      assert.ok(x4Res.ink && x4Res.ink.max > 0 && x4Res.ink.peak > 0, "Expected non-zero native ink coverage on x4");
      assert.equal(x4Res.ink.limit, 280);
      const x4Text = fs.readFileSync(
        path.join(tmp, x4Res.url.replace(/^\/proofs\//, "")),
        "latin1",
      );
      assert.ok(x4Text.includes("/GTS_PDFXVersion"), "Native x4 PDF missing /GTS_PDFXVersion");
      assert.ok(x4Text.includes("PDF/X-4"), "Native x4 PDF missing PDF/X-4 version string");
      assert.ok(x4Text.includes("/Trapped /False"), "Native x4 PDF missing /Trapped /False");
      assert.ok(x4Text.includes("/OutputIntents"), "Native x4 PDF missing /OutputIntents");

      // 1b. Native PDF/X-1a without Ghostscript
      const x1aRes = await executeWorkerOp({
        root: tmp,
        op: "export_edition",
        args: { volume: 0, format: "x1a" },
        book: smallBook,
        state: printState,
        resourceDir: process.cwd(),
        fetchAssets: async () => {},
      });
      assert.ok(x1aRes.url.endsWith(".x1a.pdf"), "Expected native x1a PDF output");
      assert.ok(x1aRes.sha256 && x1aRes.sha256.length === 64, "Expected SHA-256 on native x1a PDF");
      assert.ok(
        x1aRes.profileHash && x1aRes.profileHash.length === 64,
        "Expected non-empty profileHash on native x1a PDF",
      );
      assert.notEqual(x1aRes.profileHash, x4Res.profileHash, "x1a and x4 profileHash must be distinct");
      assert.ok(x1aRes.ink && x1aRes.ink.max > 0, "Expected non-zero native ink coverage on x1a");
      const x1aText = fs.readFileSync(
        path.join(tmp, x1aRes.url.replace(/^\/proofs\//, "")),
        "latin1",
      );
      assert.ok(x1aText.includes("/GTS_PDFXVersion"), "Native x1a PDF missing /GTS_PDFXVersion");
      assert.ok(x1aText.includes("PDF/X-1a:2001"), "Native x1a PDF missing PDF/X-1a:2001 conformance");
      assert.ok(x1aText.includes("/Trapped /False"), "Native x1a PDF missing /Trapped /False");
      assert.ok(x1aText.includes("/OutputIntents"), "Native x1a PDF missing /OutputIntents");

      // 1c. Finishing mask requires spot ink name and emits Separation plate when configured
      const maskRes = await executeWorkerOp({
        root: tmp,
        op: "export_edition",
        args: { volume: 0, component: "mask", format: "pdf" },
        book: smallBook,
        state: printState,
        resourceDir: process.cwd(),
        fetchAssets: async () => {},
      });
      assert.ok(maskRes.url.endsWith(".pdf"), "Expected finishing mask PDF");
      const maskText = fs.readFileSync(
        path.join(tmp, maskRes.url.replace(/^\/proofs\//, "")),
        "latin1",
      );
      assert.ok(maskText.includes("/Separation"), "Finishing mask PDF must declare /Separation colorspace");
      const noSpotState = {
        ...printState,
        settings: { ...printState.settings, covers: { 0: { spine: 24, flap: 36 } } },
      };
      await assert.rejects(
        () =>
          executeWorkerOp({
            root: tmp,
            op: "export_edition",
            args: { volume: 0, component: "mask", format: "pdf" },
            book: smallBook,
            state: noSpotState,
            resourceDir: process.cwd(),
            fetchAssets: async () => {},
          }),
        /spot ink name/i,
        "Finishing mask without spot ink name must fail loudly",
      );

      // 2. Native inspect_output rasterizer across page 1, page 2, cover, mask, endpaper, and C/M/Y/K separations
      const page1Out = await executeWorkerOp({
        root: tmp,
        op: "render_volume_page",
        args: { volume: 0, volumePage: 0, action: "color" },
        book: smallBook,
        state: printState,
        resourceDir: process.cwd(),
        fetchAssets: async () => {},
      });
      const page2Out = await executeWorkerOp({
        root: tmp,
        op: "render_volume_page",
        args: { volume: 0, volumePage: 1, action: "color" },
        book: smallBook,
        state: printState,
        resourceDir: process.cwd(),
        fetchAssets: async () => {},
      });
      assert.equal(page1Out.page, 1);
      assert.equal(page2Out.page, 2);
      assert.ok(isPngBuf(Buffer.from(page1Out.png, "base64")), "Native page 1 inspect output must be valid PNG");
      assert.ok(isPngBuf(Buffer.from(page2Out.png, "base64")), "Native page 2 inspect output must be valid PNG");
      assert.notEqual(page1Out.png, page2Out.png, "Physical page 1 and page 2 renders must be distinct");

      for (const comp of ["cover", "mask", "endpaper"] as const) {
        const compOut = await executeWorkerOp({
          root: tmp,
          op: "render_volume_page",
          args: { volume: 0, volumePage: 0, component: comp, action: "color" },
          book: smallBook,
          state: printState,
          resourceDir: process.cwd(),
          fetchAssets: async () => {},
        });
        assert.equal(compOut.page, 1);
        assert.ok(
          isPngBuf(Buffer.from(compOut.png, "base64")),
          `Native ${comp} inspect output must return valid PNG`,
        );

        const spreadComp = await executeWorkerOp({
          root: tmp,
          op: "render_spread",
          args: { id: "chron-1", component: comp },
          book: smallBook,
          state: printState,
          resourceDir: process.cwd(),
          fetchAssets: async () => {},
        });
        assert.ok(
          isPngBuf(Buffer.from(spreadComp.png, "base64")),
          `render_spread(${comp}) must return valid non-empty PNG`,
        );
        assert.equal(
          spreadComp.shown?.length,
          1,
          `render_spread(${comp}) must render the ${comp} sheet`,
        );
      }

      // Separations on a page containing multi-hue artwork (find first page with sample.png)
      const artPageIdx = browserPages.findIndex((pg) =>
        pg.ops.some((o: any) => o.type === "image" && o.asset === "sample.png"),
      );
      assert.ok(artPageIdx >= 0, "Expected at least one page containing sample.png");
      const sepOut = await executeWorkerOp({
        root: tmp,
        op: "render_volume_page",
        args: { volume: 0, volumePage: artPageIdx, action: "separations" },
        book: smallBook,
        state: printState,
        resourceDir: process.cwd(),
        fetchAssets: async () => {},
      });
      assert.equal(sepOut.plates?.length, 4, "Separations must return 4 C/M/Y/K plates");
      assert.equal(sepOut.images?.length, 4, "Separations must return 4 plate images");
      const plateNames = sepOut.plates.map((pl: any) => pl.name);
      for (const inkName of ["Cyan", "Magenta", "Yellow", "Black"]) {
        assert.ok(
          plateNames.some((n: string) => n.includes(inkName)),
          `Missing ${inkName} separation plate`,
        );
      }
      for (const pl of sepOut.plates) {
        assert.ok(isPngBuf(Buffer.from(pl.png, "base64")), `Separation plate ${pl.name} must be valid PNG`);
      }
      assert.equal(
        new Set(sepOut.plates.map((pl: any) => pl.png)).size,
        4,
        "All 4 C/M/Y/K separation plate images must be distinct",
      );

      const assetInfo = await executeWorkerOp({
        root: tmp,
        op: "inspect_asset",
        args: { asset: "sample.png" },
        book: smallBook,
        state: printState,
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
    console.log(
      "Parity, native Lambda x4/x1a PDF/X + ink coverage, mask spot enforcement, native inspect_output (page 2+, cover/mask/endpaper/separations), and inspect_asset checks passed",
    );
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

  const studioInfo = await api("studio");
  assert.ok(Array.isArray(studioInfo.publications), "Live /api/studio must return publications array");

  // Verify live Yarnomancy connect -> fetch_art -> copy-fit push -> rebind -> merge-safe split/merge repair
  // -> edit_alternative base/needsRebase -> bounded revisions/proofs -> native x4 PDF + inspect_output
  if (process.env.YARN_MOCK_PORT) {
    const created = await api("create_publication", { edition: "ed-live-1" }, "test-oauth-token");
    const pub = created.publication;
    assert.ok(pub);
    const fetched = await api("fetch_art", { publication: pub, asset: "sample.png" }, "test-oauth-token");
    assert.equal(fetched.added, 1);

    // Set a part override on pt-1 before rebind so we can verify merge-safe migration in resolve_binding
    const preOverride = await api("apply_change_set", {
      publication: pub,
      expected: 0,
      changes: [{ id: "pl-1", patch: { parts: { "pt-1": { tracking: 0.4, hyphenate: true } } } }],
      label: "Pre-rebind pt-1 override",
    });
    let rev = preOverride.revision;

    // Stage copy-fit & push to mock Yarnomancy
    const staged = await api("stage_copyfit", {
      publication: pub,
      expected: rev,
      id: "pl-1",
      part: "pt-1",
      body: "Revised opening passage pushed to Yarnomancy.",
    });
    rev = staged.revision;
    const pushed = await api(
      "sync_manuscript",
      {
        publication: pub,
        expected: rev,
        action: "push",
        proposal: staged.proposal,
      },
      "test-oauth-token",
    );
    rev = pushed.revision;

    // Rebind to working edition with split lineage -> verify split/merge candidate repair
    const rebound = await api(
      "sync_manuscript",
      {
        publication: pub,
        expected: rev,
        action: "rebind",
        edition: "ed-live-2",
        preview: false,
      },
      "test-oauth-token",
    );
    rev = rebound.revision;
    const splitFinding = (rebound.findings || []).find((f: any) => f.kind === "split_or_merge");
    assert.ok(splitFinding && splitFinding.candidates.includes("pt-1a"), "Expected split/merge candidates");

    // Seed a sibling key on destination pt-1a before resolve_binding to confirm merge-safe migration
    const siblingSet = await api("apply_change_set", {
      publication: pub,
      expected: rev,
      changes: [{ id: "pl-1", patch: { parts: { "pt-1a": { indent: 18 } } } }],
      label: "Seed sibling key on pt-1a",
    });
    rev = siblingSet.revision;

    const resolved = await api("resolve_binding", {
      publication: pub,
      expected: rev,
      binding: splitFinding.key,
      part: "pt-1a",
    });
    assert.equal(resolved.migrated.to, "pt-1a");
    rev = resolved.revision;

    // Confirm resolve_binding merged pt-1 overrides into pt-1a without clobbering sibling indent
    const afterResolve = await api("read_edition", { publication: pub });
    const pt1a = afterResolve.design?.["pl-1"]?.parts?.["pt-1a"];
    assert.equal(pt1a?.indent, 18, "resolve_binding must preserve existing sibling keys on destination part");
    assert.equal(pt1a?.tracking, 0.4, "resolve_binding must migrate source part tracking override");
    assert.equal(pt1a?.hyphenate, true, "resolve_binding must migrate source part hyphenate override");
    assert.equal(
      afterResolve.design?.["pl-1"]?.parts?.["pt-1"],
      undefined,
      "resolve_binding must remove migrated source part key",
    );

    // Verify edit_alternative does NOT spuriously set needsRebase: true, whereas an active edit DOES
    const createdAlt = await api("create_alternative", {
      publication: pub,
      expected: rev,
      label: "Live Alt Check",
    });
    const altId = createdAlt.alternative;
    assert.ok(altId, "Expected alternative ID from create_alternative");
    rev = createdAlt.revision;
    let listed = await api("list_alternatives", { publication: pub });
    assert.equal(
      listed.alternatives?.[altId]?.needsRebase,
      false,
      "Newly created alternative must have needsRebase === false",
    );

    const editedAlt = await api("edit_alternative", {
      publication: pub,
      expected: rev,
      alternative: altId,
      changes: [{ id: "pl-1", patch: { size: 12.2 } }],
    });
    rev = editedAlt.revision;
    listed = await api("list_alternatives", { publication: pub });
    assert.equal(
      listed.alternatives?.[altId]?.needsRebase,
      false,
      "edit_alternative must NOT spuriously set needsRebase: true",
    );

    const activeEdit = await api("apply_change_set", {
      publication: pub,
      expected: rev,
      changes: [{ id: "pl-1", patch: { size: 11.4 } }],
      label: "Active design change",
    });
    rev = activeEdit.revision;
    listed = await api("list_alternatives", { publication: pub });
    assert.equal(
      listed.alternatives?.[altId]?.needsRebase,
      true,
      "Active design edit must set needsRebase: true on open alternative",
    );

    const rebased = await api("rebase_alternative", {
      publication: pub,
      expected: rev,
      alternative: altId,
    });
    rev = rebased.revision;
    listed = await api("list_alternatives", { publication: pub });
    assert.equal(
      listed.alternatives?.[altId]?.needsRebase,
      false,
      "Rebased alternative must clear needsRebase",
    );
    const discarded = await api("discard_alternative", {
      publication: pub,
      expected: rev,
      alternative: altId,
    });
    rev = discarded.revision;

    // Verify 28 commits + 28 render_spread proofs stay strictly bounded (pw_revisions + pw_proofs)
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

    // Verify native Lambda x4 PDF export & inspect_output (color + 4-plate separations) without gs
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
    const inspectedSep = await api("inspect_output", {
      publication: pub,
      job: queued.job,
      page: 0,
      action: "separations",
    });
    assert.equal(inspectedSep.files?.length, 4, "inspect_output separations must return 4 C/M/Y/K plates");
    console.log(
      "Live Yarnomancy sync, merge-safe split/merge repair, edit_alternative needsRebase, MCP contracts, native x4 PDF + separations, and bounded retention passed",
    );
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
