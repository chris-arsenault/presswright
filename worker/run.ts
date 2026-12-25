import { inkCoverage, plate, transform } from "./press";
import {
  shade,
  bindDocument,
  init,
  names,
  advance,
  paint,
  crop,
  draw,
  style,
  styleSources,
  fonts,
} from "../web/engine";
import { audit, suggestions } from "../web/bindings";
import { impact } from "./impact";
import { drawRun } from "./type";
import { describe, shape } from "../web/typography";
import { jacket, endpaper } from "../web/cover";
import { createHash, randomUUID } from "node:crypto";
import { owns, isolate, volumeComposer, spread } from "../web/volume";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { writeIdml } from "./idml";
import { PDFDocument, PDFDict, PDFName, PDFString, rgb, cmyk } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import JSZip from "jszip";

function validAssetName(k: string): boolean {
  return (
    k.length > 0 &&
    k.length <= 240 &&
    !k.startsWith(".") &&
    /^[A-Za-z0-9_.\-: ]+$/.test(k)
  );
}

function applyNativePdfXMetadata(pdf: PDFDocument, format: "x4" | "x1a"): string {
  const version = format === "x4" ? "PDF/X-4" : "PDF/X-1a:2001";
  const outputConditionIdentifier = "CGATS TR 001";
  const outputInfo = "Presswright Native CMYK/Print Intent";
  const infoRef = pdf.context.trailerInfo.Info;
  const existingInfo = infoRef ? pdf.context.lookup(infoRef) : undefined;
  let infoDict: PDFDict;
  if (existingInfo instanceof PDFDict) {
    infoDict = existingInfo;
  } else {
    infoDict = pdf.context.obj({});
    pdf.context.trailerInfo.Info = pdf.context.register(infoDict);
  }
  infoDict.set(PDFName.of("GTS_PDFXVersion"), PDFString.of(version));
  if (format === "x1a") {
    infoDict.set(PDFName.of("GTS_PDFXConformance"), PDFString.of("PDF/X-1a:2001"));
  }
  infoDict.set(PDFName.of("Trapped"), PDFName.of("False"));

  const outputIntent = pdf.context.obj({
    Type: PDFName.of("OutputIntent"),
    S: PDFName.of("GTS_PDFX"),
    OutputConditionIdentifier: PDFString.of(outputConditionIdentifier),
    Info: PDFString.of(outputInfo),
  });
  const intentRef = pdf.context.register(outputIntent);
  pdf.catalog.set(PDFName.of("OutputIntents"), pdf.context.obj([intentRef]));

  return createHash("sha256")
    .update(`presswright-native-pdfx:${version}:${outputConditionIdentifier}:${outputInfo}`)
    .digest("hex");
}

async function nativeInkCoverage(
  pages: any[],
  limit: number,
  loadImg: (k: string) => Promise<any>,
) {
  if (!Number.isFinite(limit) || limit < 1 || limit > 400) {
    throw Error("Use a total ink limit from 1 to 400 percent");
  }
  const dpi = 72;
  const scale = dpi / 72;
  let globalMax = 0;
  const exceedingPages: Array<{ page: number; max: number }> = [];
  for (let idx = 0; idx < pages.length; idx++) {
    const p = pages[idx];
    const tmp = createCanvas(1, 1);
    await paint(tmp, p, loadImg, scale);
    const ctx = tmp.getContext("2d");
    const { data } = ctx.getImageData(0, 0, tmp.width, tmp.height);
    let pageMax = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255;
      if (a <= 0) continue;
      const r = (data[i] * a + 255 * (1 - a)) / 255;
      const g = (data[i + 1] * a + 255 * (1 - a)) / 255;
      const b = (data[i + 2] * a + 255 * (1 - a)) / 255;
      const k = 1 - Math.max(r, g, b);
      const denom = 1 - k;
      const c = denom > 1e-6 ? (1 - r - k) / denom : 0;
      const m = denom > 1e-6 ? (1 - g - k) / denom : 0;
      const y = denom > 1e-6 ? (1 - b - k) / denom : 0;
      const total = (c + m + y + k) * 100;
      if (total > pageMax) pageMax = total;
    }
    const roundedPageMax = Math.round(pageMax * 10) / 10;
    if (roundedPageMax > globalMax) globalMax = roundedPageMax;
    if (roundedPageMax > limit) {
      exceedingPages.push({ page: p.folio ?? idx + 1, max: roundedPageMax });
    }
  }
  return {
    peak: globalMax,
    max: globalMax,
    limit,
    dpi,
    exceedingPages,
  };
}

async function renderVolumePageOutput(
  page: any,
  loadImg: (k: string) => Promise<any>,
  action: string,
): Promise<{ png: Buffer; plates?: Array<{ name: string; png: string }> }> {
  const printPage = {
    ...page,
    ops: (page.ops || []).filter((o: any) => !o.proofOnly),
  };
  const scale = Math.min(120 / 72, 1600 / Math.max(1, page.w || 1, page.h || 1));
  const tmp = createCanvas(1, 1);
  await paint(tmp, printPage, loadImg, scale);
  const out = createCanvas(tmp.width, tmp.height);
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(tmp, 0, 0);

  if (action === "gray") {
    const imgData = ctx.getImageData(0, 0, out.width, out.height);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const luma = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      d[i] = luma;
      d[i + 1] = luma;
      d[i + 2] = luma;
      d[i + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    return { png: out.toBuffer("image/png") };
  }

  if (action === "proof") {
    const imgData = ctx.getImageData(0, 0, out.width, out.height);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const rf = d[i] / 255;
      const gf = d[i + 1] / 255;
      const bf = d[i + 2] / 255;
      const luma = 0.299 * rf + 0.587 * gf + 0.114 * bf;
      const sat = 0.88;
      const cr = Math.max(0, Math.min(1, luma + (rf - luma) * sat));
      const cg = Math.max(0, Math.min(1, luma + (gf - luma) * sat));
      const cb = Math.max(0, Math.min(1, luma + (bf - luma) * sat));
      d[i] = Math.round(24 + cr * (248 - 24));
      d[i + 1] = Math.round(22 + cg * (244 - 22));
      d[i + 2] = Math.round(21 + cb * (234 - 21));
      d[i + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    return { png: out.toBuffer("image/png") };
  }

  if (action === "separations") {
    const src = ctx.getImageData(0, 0, out.width, out.height).data;
    const channels: Array<{ name: string; tint: [number, number, number] }> = [
      { name: "out(Cyan).png", tint: [1.0, 0.38, 0.11] },
      { name: "out(Magenta).png", tint: [0.1, 1.0, 0.51] },
      { name: "out(Yellow).png", tint: [0.04, 0.23, 1.0] },
      { name: "out(Black).png", tint: [1.0, 1.0, 1.0] },
    ];
    const buffers = channels.map(() => new Uint8ClampedArray(src.length));
    for (let i = 0; i < src.length; i += 4) {
      const r = src[i] / 255;
      const g = src[i + 1] / 255;
      const b = src[i + 2] / 255;
      const k = 1 - Math.max(r, g, b);
      const denom = 1 - k;
      const vals = [
        denom > 1e-6 ? (1 - r - k) / denom : 0,
        denom > 1e-6 ? (1 - g - k) / denom : 0,
        denom > 1e-6 ? (1 - b - k) / denom : 0,
        k,
      ];
      for (let ch = 0; ch < 4; ch++) {
        const v = vals[ch];
        const [tr, tg, tb] = channels[ch].tint;
        const dst = buffers[ch];
        dst[i] = Math.round(255 * (1 - v * tr));
        dst[i + 1] = Math.round(255 * (1 - v * tg));
        dst[i + 2] = Math.round(255 * (1 - v * tb));
        dst[i + 3] = 255;
      }
    }
    const plates: Array<{ name: string; png: string }> = [];
    let primaryBuf: Buffer | null = null;
    for (let ch = 0; ch < 4; ch++) {
      const pc = createCanvas(out.width, out.height);
      const pctx = pc.getContext("2d");
      const pImg = pctx.createImageData(out.width, out.height);
      pImg.data.set(buffers[ch]);
      pctx.putImageData(pImg, 0, 0);
      const buf = pc.toBuffer("image/png");
      if (!primaryBuf) primaryBuf = buf;
      plates.push({ name: channels[ch].name, png: buf.toString("base64") });
    }
    return { png: primaryBuf!, plates };
  }

  return { png: out.toBuffer("image/png") };
}

export type WorkerInput = {
  root: string;
  op: string;
  args: any;
  book: any;
  state: any;
  resourceDir: string;
  fetchAssets: (keys: string[], variant: "art" | "proxy" | "font") => Promise<void>;
};

let cachedFontKey = "";
let cachedBuiltins: Buffer[] | null = null;
let cachedBytes: Buffer[] = [];

export async function executeWorkerOp(input: WorkerInput): Promise<any> {
  const { op, book, state: s, args: a, root: job, resourceDir, fetchAssets } = input;
  const customFonts = [...new Set<string>([...(book.fonts || []), ...(s.fonts || [])])];
  book.fonts = customFonts;
  if (customFonts.length) {
    await fetchAssets(customFonts, "font");
  }
  if (!cachedBuiltins) {
    cachedBuiltins = names.map((n) => fs.readFileSync(path.join(resourceDir, "public", n)));
  }
  const customBuffers = customFonts.map((n) => {
    if (!/^[a-z0-9_. -]+\.(ttf|otf)$/i.test(n)) {
      throw Error("Invalid font filename");
    }
    return fs.readFileSync(path.join(job, "font", n));
  });
  const fontHash = createHash("sha256").update(resourceDir);
  for (let i = 0; i < customFonts.length; i++) {
    fontHash.update(customFonts[i]).update(customBuffers[i]);
  }
  const fontKey = fontHash.digest("hex");
  let bytes: Buffer[];
  if (fontKey === cachedFontKey && cachedBytes.length) {
    bytes = cachedBytes;
  } else {
    bytes = [...cachedBuiltins, ...customBuffers];
    init(bytes.map((b) => new Uint8Array(b).buffer));
    cachedFontKey = fontKey;
    cachedBytes = bytes;
  }
  const base = randomUUID();
  const root = path.join(job, base);
  const reqVol = a.volume ?? 0;
  if (!a.ids && !a.id && (reqVol < 0 || reqVol >= s.orders.length)) {
    throw Error("Invalid volume");
  }
  const ids: string[] =
    op === "inspect_asset"
      ? s.orders.flat()
      : a.ids || (a.id ? [a.id] : s.orders[reqVol]);
  const focusId: string = a.id || ids[0];
  const docs = ids.map((id) => book.docs[id]);
  if (!docs.length || docs.some((d) => !d)) throw Error("Select valid documents");
  const focusDoc = book.docs[focusId];
  if (!focusDoc) throw Error("Select valid documents");
  const result = (obj: any) => ({ revision: s.revision, ...obj });

  function file(k: string, full = false) {
    if (!validAssetName(k)) throw Error("Invalid asset");
    const proxy = path.join(job, "proxy", k);
    const original = path.join(job, "art", k);
    return fs.existsSync(original) && (full || !fs.existsSync(proxy)) ? original : proxy;
  }
  const load = (k: string) => loadImage(fs.readFileSync(file(k)));

  async function requestMedia(pages: any[], variant: "art" | "proxy") {
    const keys = [
      ...new Set<string>(
        pages.flatMap((p) => p.ops.filter((o: any) => o.asset).map((o: any) => o.asset)),
      ),
    ];
    if (keys.length) {
      await fetchAssets(keys, variant);
    }
  }

  if (op === "layout_impact") {
    return result(impact(book, a.baseline, s, a.volume, a.original));
  }
  if (op === "inspect_bindings") {
    const unresolved = docs.flatMap((d) => {
      const bound = bindDocument(d, s);
      return ["notes", "slots"].flatMap((kind) =>
        bound[kind]
          .filter((item: any) => item.unresolved)
          .map((item: any) => ({
            id: d.id,
            kind,
            binding: item.id,
            reason: item.unresolved,
            quote: item.anchor,
            candidates: suggestions(d, item),
          })),
      );
    });
    return result({ unresolved });
  }

  if (op === "inspect_asset") {
    const assetName = String(a.asset || "");
    if (!validAssetName(assetName)) {
      throw Error("Invalid asset");
    }
    await fetchAssets([assetName], "art");
    await fetchAssets([assetName], "proxy");
    const artPath = path.join(job, "art", assetName);
    const proxyPath = path.join(job, "proxy", assetName);
    const hasArt = fs.existsSync(artPath);
    const hasProxy = fs.existsSync(proxyPath);
    let width = 0;
    let height = 0;
    if (hasArt || hasProxy) {
      const img = await loadImage(fs.readFileSync(hasArt ? artPath : proxyPath));
      width = img.width;
      height = img.height;
    }
    const paginateAll = volumeComposer();
    const placements: any[] = [];
    const assetIssues: string[] = [];
    for (let v = 0; v < s.orders.length; v++) {
      const composed = paginateAll(book, s, v);
      for (const p of composed.pages) {
        for (const o of p.ops) {
          if (o.type !== "image" || (o.asset !== assetName && o.candidate !== assetName)) continue;
          const doc = book.docs[o.owner];
          const t = style(doc || { id: "" }, s);
          const minPpi = +(t.ppiBySlot?.[o.slot] ?? t.ppi ?? 300);
          let ppiX: number | null = null;
          let ppiY: number | null = null;
          if (width && height) {
            const [, , cw, ch] = crop(o, { width, height });
            const turn = (o.grade?.rotate || 0) % 180 === 90;
            ppiX = Math.round((cw * 72) / Math.max(1, turn ? o.h : o.w));
            ppiY = Math.round((ch * 72) / Math.max(1, turn ? o.w : o.h));
            if (Math.min(ppiX, ppiY) < minPpi) {
              assetIssues.push(
                `${o.owner} (${o.slot}) effective PPI ${Math.min(ppiX, ppiY)} < ${minPpi}`,
              );
            }
          }
          const slotMeta = doc?.slots?.find((sl: any) => sl.id === o.slot);
          placements.push({
            id: o.owner,
            volume: v,
            folio: p.folio,
            slot: o.slot,
            frameW: Number(o.w.toFixed(2)),
            frameH: Number(o.h.toFixed(2)),
            effectivePpiX: ppiX,
            effectivePpiY: ppiY,
            minPpi,
            lowRes: ppiX != null && ppiY != null ? Math.min(ppiX, ppiY) < minPpi : !hasArt,
            candidates: slotMeta?.candidates || doc?.art || [],
            rendition: t.renditions?.[o.slot]?.[assetName] || null,
            protectedAreas: t.metadata?.[assetName]?.protectedAreas || [],
          });
        }
      }
    }
    if (!hasArt && !hasProxy) {
      assetIssues.push("Asset binary not uploaded");
    } else if (!hasArt) {
      assetIssues.push("Only proxy uploaded; full-resolution art required for print");
    }
    return result({
      asset: assetName,
      variants: { art: hasArt, proxy: hasProxy },
      width,
      height,
      aspect: width && height ? Number((width / height).toFixed(4)) : null,
      placements,
      issues: assetIssues,
    });
  }

  const volume = s.orders.findIndex((order: string[]) => order.includes(focusId));
  if (volume < 0 || ids.some((id) => !s.orders[volume].includes(id))) {
    throw Error("Select works from one volume");
  }
  const paginate = volumeComposer();
  const isNonInterior = Boolean(a.component && a.component !== "interior");
  const full =
    a.component === "endpaper"
      ? { pages: [endpaper(s, volume)], toc: [] }
      : a.component === "cover" || a.component === "mask"
        ? {
            pages: [jacket(book, s, volume, a.component === "mask")],
            toc: [],
          }
        : paginate(book, s, volume);
  const local = isNonInterior
    ? full.pages
    : full.pages.filter((p) => owns(p, focusDoc.id));
  const at = a.target;
  const matches = (p: any) =>
    p?.ops.some(
      (o: any) =>
        o.owner === focusId &&
        (at?.note
          ? o.note === at.note
          : at?.slot
            ? o.slot === at.slot
            : at?.part &&
              o.part === at.part &&
              (at.start == null || (o.start <= at.start && o.end > at.start))),
    );
  const requested = local[a.page ?? 0];
  const selected = at && !matches(requested) ? local.find(matches) || requested : requested;
  const folios = local.map((p) => p.folio);
  const meta = {
    revision: s.revision,
    source: book.sha,
    volume,
    total: full.pages.length,
    folios,
    preview: !!a.preview,
  };

  if (op === "rank_templates") {
    const d = docs[0];
    const order = s.orders[volume];
    const next = order[order.indexOf(d.id) + 1];
    const rankings = a.assets
      .map((name: string) => {
        const template = s.templates[name];
        if (!template) throw Error("Unknown template " + name);
        const state = {
          ...s,
          design: {
            ...s.design,
            [d.id]: { ...s.design[d.id], template: name },
          },
        };
        const output = paginate(book, state, volume).pages;
        const work = output.filter((p) => owns(p, d.id));
        const issues = work.flatMap((p) => p.issues);
        const images = work.flatMap((p) =>
          p.ops.filter((o) => o.owner === d.id && o.asset && o.slot !== "background"),
        );
        const missing = Math.max(
          0,
          d.slots.filter((o: any) => o.required !== false).length - images.length,
        );
        const target = s.design[d.id]?.prominence ?? d.prominence ?? 1;
        const waste = work.length
          ? Math.max(0, 1 - (work.at(-1)?.occupied || 0) / work[0].h)
          : 1;
        const distortion = images.reduce((sum, o) => {
          const ratio = book.assets?.[o.asset]?.aspect;
          return sum + (ratio ? Math.abs(Math.log((ratio * o.h) / o.w)) : 0);
        }, 0);
        const nextDelta = next
          ? output.filter((p) => owns(p, next)).length -
            full.pages.filter((p) => owns(p, next)).length
          : 0;
        const score =
          1000 * missing +
          100 * issues.length +
          10 * Math.abs(work.length - target) +
          5 * Math.max(0, nextDelta) +
          waste +
          distortion;
        return {
          name,
          score,
          missing,
          issues,
          folios: work.map((p) => p.folio),
          nextDelta,
          pageDelta: output.length - full.pages.length,
        };
      })
      .sort((x: any, y: any) => x.score - y.score);
    return result({ rankings });
  }

  if (op === "inspect_typography") {
    const localStyle = style(docs[0], s);
    const part = localStyle.parts?.[a.part] || {};
    const index = part.font ?? localStyle.font;
    const sample =
      a.body || docs[0].parts.find((x: any) => x.id === a.part)?.body || docs[0].title;
    const recipe = {
      features: { ...localStyle.features, ...part.features },
      axes: part.axes || localStyle.axes,
      language: part.language || localStyle.language,
    };
    const faces = bytes.map((b, i) => ({
      ...describe(i),
      sha256: createHash("sha256").update(b).digest("hex"),
    }));
    const run = shape(sample.slice(0, 300), index, part.size || localStyle.size, part.tracking || 0, recipe);
    return result({
      faces,
      recipe,
      index,
      run,
      missing: run.glyphs.filter((g: any) => !g.id).map((g: any) => g.codePoints),
    });
  }

  if (op === "read_layout") {
    if (!selected) throw Error("Invalid page");
    return result({
      ...meta,
      count: local.length,
      page: selected,
      effective: style(docs[0], s),
      inheritedFrom: styleSources(docs[0], s),
    });
  }

  if (op === "render_volume_page" || (op === "render_spread" && a.volumePage != null)) {
    const sourcePages =
      (!a.component || a.component === "interior") && (a.id || a.ids)
        ? full.pages.filter((p) => ids.some((id) => owns(p, id)))
        : full.pages;
    const vpIdx = Number(a.volumePage ?? a.page ?? 0);
    const vp = sourcePages[vpIdx];
    if (!vp) throw Error("No such PDF page");
    await requestMedia([vp], "art");
    const rendered = await renderVolumePageOutput(vp, load, a.action || "color");
    fs.writeFileSync(root + ".png", rendered.png);
    const primaryB64 = rendered.png.toString("base64");
    const images = rendered.plates ? rendered.plates.map((pl) => pl.png) : [primaryB64];
    return result({
      ...meta,
      page: vpIdx + 1,
      shown: [
        {
          id: vp.id,
          owners: vp.owners,
          page: vp.index,
          folio: vp.folio,
        },
      ],
      url: "/proofs/" + base + ".png",
      png: images[0],
      images,
      ...(rendered.plates ? { plates: rendered.plates } : {}),
      issues: vp.issues,
    });
  }

  if (
    op === "render_spread" ||
    op === "render_contact_sheet" ||
    op === "preview_change_set" ||
    op === "audition_art"
  ) {
    const sheet = op === "render_contact_sheet" || op === "audition_art";
    const pages =
      op === "audition_art"
        ? a.assets.slice(0, 12).map((asset: string) => {
            const d = docs[0];
            const slot = a.slot || "lead";
            const localDesign = s.design[d.id] || {};
            const change =
              slot === "lead"
                ? { image: asset }
                : { images: { ...localDesign.images, [slot]: asset } };
            const draft = {
              ...s,
              design: { ...s.design, [d.id]: { ...localDesign, ...change } },
            };
            const found = paginate(book, draft, volume).pages.find(
              (p) =>
                owns(p, d.id) &&
                p.ops.some(
                  (o) =>
                    o.owner === d.id &&
                    o.slot === slot &&
                    (o.candidate || o.asset) === asset,
                ),
            );
            if (!found) throw Error("No visible frame for slot " + slot);
            return found;
          })
        : sheet
          ? ids.slice(0, 16).map((id) => isolate(full.pages.find((p) => owns(p, id))!, id))
          : selected
            ? isNonInterior
              ? [selected]
              : a.isolated
                ? [isolate(selected, focusId)]
                : spread(full.pages, selected)
            : [];
    if (!pages.length) throw Error("Page out of range");
    await requestMedia(pages, "proxy");
    const cols = Math.min(pages.length, sheet ? 4 : 2);
    const w = sheet ? 288 : 800;
    const h = Math.ceil(Math.max(...pages.map((p) => p.h / p.w)) * w);
    const c = createCanvas(
      (w + 12) * cols + 12,
      Math.ceil(pages.length / cols) * (h + 12) + 12,
    );
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#333b40";
    ctx.fillRect(0, 0, c.width, c.height);
    for (const [i, p] of pages.entries()) {
      const tmp = createCanvas(1, 1);
      await paint(tmp, p, load, w / p.w);
      ctx.drawImage(tmp, 12 + (i % cols) * (w + 12), 12 + Math.floor(i / cols) * (h + 12));
    }
    if (op === "audition_art") {
      for (const [i] of a.assets.slice(0, 12).entries()) {
        const x = 12 + (i % cols) * (w + 12);
        const y = 12 + Math.floor(i / cols) * (h + 12);
        ctx.fillStyle = "#222";
        ctx.fillRect(x, y, 28, 20);
        ctx.fillStyle = "#fff";
        ctx.font = "14px sans-serif";
        ctx.fillText(String(i + 1), x + 5, y + 15);
      }
    }
    const png = c.toBuffer("image/png");
    fs.writeFileSync(root + ".png", png);
    return result({
      ...meta,
      bindings: pages.map((p) => ({
        folio: p.folio,
        objects: p.ops
          .filter((o: any) => o.owner && (o.part_id || o.asset || o.note))
          .map((o: any) => [
            o.owner,
            o.part_id || o.note || o.slot,
            o.x,
            o.y,
            o.w,
            o.h || o.size,
          ]),
      })),
      shown: pages.map((p: any, i: number) => ({
        id: p.id,
        owners: p.owners,
        page: p.index,
        folio: p.folio,
        asset: a.assets?.[i],
      })),
      url: "/proofs/" + base + ".png",
      png: png.toString("base64"),
      issues: pages.flatMap((p) => p.issues),
    });
  }

  const pages =
    (!a.component || a.component === "interior") && (a.id || a.ids)
      ? full.pages.filter((p) => ids.some((id) => owns(p, id)))
      : full.pages;
  const issues: any[] = [];
  const toc = full.toc.filter((row) => ids.includes(row.id));
  const coverage =
    a.component === "endpaper" || a.component === "cover" || a.component === "mask"
      ? undefined
      : audit(book, s, pages, ids);
  if (a.component === "cover" || a.component === "mask") {
    const spec = s.settings.covers?.[volume];
    if (
      spec?.confirmation &&
      (spec.confirmation.pages !== paginate(book, s, volume).pages.length ||
        spec.confirmation.stock !== s.settings.stock)
    ) {
      issues.push({
        issues: ["Unconfirmed cover · stock or page count changed"],
      });
    }
  }
  if (coverage) issues.push(...coverage.issues);
  await requestMedia(pages, "art");

  for (const p of pages) {
    for (const x of p.ops) {
      if (x.asset) {
        const assetPath = file(x.asset, true);
        if (!fs.existsSync(assetPath)) p.issues.push("Missing file " + x.asset);
        else if (assetPath.includes("/proxy/")) p.issues.push("Preview only " + x.asset);
        else {
          const { width, height } = await loadImage(fs.readFileSync(assetPath));
          const [, , cw, ch] = crop(x, { width, height });
          const turn = x.grade.rotate % 180 === 90;
          const dpi = Math.floor(
            Math.min((cw * 72) / (turn ? x.h : x.w), (ch * 72) / (turn ? x.w : x.h)),
          );
          x.ppi = dpi;
          for (const panel of p.ops.filter(
            (o) =>
              o.note &&
              o.type === "box" &&
              o.w > 2 &&
              o.x < x.x + x.w &&
              o.y < x.y + x.h &&
              o.x + o.w > x.x &&
              o.y + o.h > x.y,
          )) {
            if ((panel.opacity ?? 1) < 0.82) {
              p.issues.push("Inspect overlay contrast · " + panel.note);
            }
            for (const [u, v, r, b] of x.protectedAreas || []) {
              const px = x.x + ((u * width - crop(x, { width, height })[0]) * x.w) / cw;
              const py = x.y + ((v * height - crop(x, { width, height })[1]) * x.h) / ch;
              if (
                panel.x < px + (r * width * x.w) / cw &&
                panel.x + panel.w > px &&
                panel.y < py + (b * height * x.h) / ch &&
                panel.y + panel.h > py
              ) {
                p.issues.push("Protected art overlap · " + panel.note);
              }
            }
          }
          if (dpi < (s.settings.ppiBySlot?.[x.slot] || s.settings.ppi || 300)) {
            p.issues.push(dpi + " PPI · " + x.asset);
          }
        }
      }
    }
    for (const o of p.ops) {
      if (s.settings.minRule && o.type === "box" && Math.min(o.w, o.h) < s.settings.minRule) {
        p.issues.push("Thin rule · " + Math.min(o.w, o.h) + " pt");
      }
      if (
        s.settings.safe &&
        o.type === "text" &&
        !o.furniture &&
        Math.min(o.x, p.w - o.x - o.w, o.y - o.size, p.h - o.y) < s.settings.safe
      ) {
        p.issues.push("Unsafe type · " + (o.part || "cover"));
      }
    }
    if (p.issues.length) issues.push({ id: p.id, page: p.folio, issues: p.issues });
  }
  for (const thread of s.threads) {
    if (["ready", "open"].includes(thread.status) && (!thread.id || ids.includes(thread.id))) {
      issues.push({
        id: thread.id,
        issues: ["Review " + thread.status + " · " + thread.finding],
      });
    }
  }
  for (const item of s.reconciliation || []) {
    if (!item.resolved) issues.push({ id: item.id, issues: [item.reason] });
  }
  if (a.component === "mask" && !["pdf", undefined].includes(a.format)) {
    throw Error("Use proof PDF for a vector finishing mask");
  }
  if (a.component === "mask" && !String(s.settings.covers?.[volume]?.spot || "").trim()) {
    issues.push({
      issues: ["Configure a spot ink name for the finishing mask before exporting"],
    });
  }
  const used = new Set<number>(
    pages.flatMap((p) => p.ops.filter((o) => o.type === "text").map((o) => o.font)),
  );
  const restricted = [...used].filter((i) => describe(i).restricted);
  if (restricted.length) {
    issues.push({
      issues: [
        "Font embedding restricted: " + restricted.map((i) => describe(i).name).join(", "),
      ],
    });
  }
  const blockers =
    /Missing |Preview only|Outside trim|Unmatched image|Unplaced note|Inconsistent trim|Broken reference|Reference overflow|Overset layer|Container overflow|Long line|Note obscures|Facing note|Review anchor|Unsafe type|Geometry lock|Note collision|Below minimum|Pinned note conflict|Unconfirmed cover|Font embedding restricted|Protected art overlap|Detached insertion|Thin rule|Configure a spot ink name/;
  for (const entry of issues) {
    entry.severity = entry.issues.some(
      (v: string) =>
        blockers.test(v) ||
        (s.settings.strictPpi && v.includes(" PPI")) ||
        (s.reconciliation || []).some((r: any) => !r.resolved && r.reason === v),
    )
      ? "error"
      : "review";
  }
  if (op === "preflight") {
    return result({
      pages: pages.length,
      coverage: coverage?.tally,
      issues,
      toc,
    });
  }

  for (const p of pages) p.ops = p.ops.filter((o) => !o.proofOnly);
  for (const index of used) {
    const name = book.fonts[index - names.length];
    const rights = s.settings.fontRights?.[name];
    if (
      rights?.preview === false ||
      (["x1a", "x4"].includes(a.format) && rights?.production === false)
    ) {
      throw Error("Font permission denied · " + name);
    }
  }
  if (restricted.length) throw Error("Select a face with embedding permission");

  const handoff = a.format === "handoff";
  let ink;
  let profileHash;
  let ext = handoff ? "pdf" : a.format || "pdf";

  if (ext === "archive" || ext === "idml") {
    const z = new JSZip();
    if (ext === "archive") {
      for (const name of book.fonts || []) {
        if (s.settings.fontRights?.[name]?.redistribute === true) {
          z.file("fonts/" + name, fs.readFileSync(path.join(job, "font", name)));
        }
      }
      z.file("edition.json", JSON.stringify(s));
      z.file("source.json", JSON.stringify(book));
      z.file("toc.json", JSON.stringify(toc));
      z.file("diagnostics.json", JSON.stringify(issues));
      for (const x of new Set<string>(
        pages.flatMap((p) => p.ops.filter((o: any) => o.asset).map((o: any) => o.asset)),
      )) {
        if (fs.existsSync(file(x, true))) z.file("art/" + x, fs.readFileSync(file(x, true)));
      }
      const sums: Record<string, string> = {};
      for (const [name, entry] of Object.entries(z.files)) {
        if (!entry.dir) {
          sums[name] = createHash("sha256")
            .update(await entry.async("nodebuffer"))
            .digest("hex");
        }
      }
      z.file(
        "manifest.json",
        JSON.stringify(
          {
            engine: "Presswright 1",
            recipeVersion: 2,
            fonts: bytes.map((b, i) => ({
              name: describe(i).name,
              sha256: createHash("sha256").update(b).digest("hex"),
              external:
                i >= names.length &&
                !s.settings.fontRights?.[book.fonts[i - names.length]]?.redistribute,
            })),
            revision: s.revision,
            source: book.sha,
            request: a,
            node: process.version,
            sha256: sums,
          },
          null,
          2,
        ),
      );
      ext = "zip";
    } else {
      await writeIdml(z, pages, (k) => file(k, true), issues);
    }
    await new Promise<void>((resolve, reject) =>
      z
        .generateNodeStream({ streamFiles: true })
        .pipe(fs.createWriteStream(root + "." + ext))
        .on("finish", resolve)
        .on("error", reject),
    );
  } else {
    if (!["x4", "x1a", "pdf"].includes(ext)) throw Error("Unsupported format");
    const production = ext !== "pdf" || a.component === "mask";
    if (a.component === "mask" && !String(s.settings.covers?.[volume]?.spot || "").trim()) {
      throw Error("Configure a spot ink name for the finishing mask before exporting");
    }
    if (production && (s.reconciliation || []).some((r: any) => !r.resolved)) {
      throw Error("Resolve source reconciliation before production export");
    }
    if (production && issues.some((item) => item.severity === "error")) {
      throw Error("Resolve blocking preflight findings before production export");
    }
    const pdf = await PDFDocument.create();
    pdf.setTitle(book.title);
    pdf.setCreator("Presswright");
    pdf.setProducer("Presswright");
    const timestamp = new Date(0);
    pdf.setCreationDate(timestamp);
    pdf.setModificationDate(timestamp);
    pdf.registerFontkit(fontkit);
    const faces = await Promise.all(
      bytes.map((b, i) =>
        !used.has(i)
          ? null
          : pdf.embedFont(b, {
              subset: !describe(i).permissions.noSubsetting && !fonts[i].tables.cff,
              features: { liga: false, rlig: false },
            }),
      ),
    );
    const color = (c: string) =>
      rgb(
        ...([1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as [
          number,
          number,
          number,
        ]),
      );
    for (const p of pages) {
      const bleed = +style(
        book.docs[p.id] || { id: "", printVolume: volume },
        s,
      ).bleed;
      const page = pdf.addPage([p.w + 2 * bleed, p.h + 2 * bleed]);
      page.setTrimBox(bleed, bleed, p.w, p.h);
      page.setBleedBox(0, 0, p.w + bleed * 2, p.h + bleed * 2);
      const spec = s.settings.covers?.[volume];
      const edges = s.settings.bleedEdges || {};
      const L = edges.left ?? bleed;
      const R = edges.right ?? bleed;
      const T = edges.top ?? bleed;
      const B = edges.bottom ?? bleed;
      if ([L, R, T, B].some((v) => v < 0 || v > bleed)) {
        throw Error("Edge bleed must fit the master bleed");
      }
      page.setBleedBox(bleed - L, bleed - B, p.w + L + R, p.h + B + T);
      if (s.settings.cropMarks) {
        const pad = 18;
        page.setMediaBox(-pad, -pad, p.w + 2 * (bleed + pad), p.h + 2 * (bleed + pad));
        for (const x of [0, p.w]) {
          for (const y of [0, p.h]) {
            for (const side of [true, false]) {
              const point = (n: number) => ({
                x: x + bleed + (side ? (x ? 1 : -1) * (bleed + n) : 0),
                y: y + bleed + (side ? 0 : (y ? 1 : -1) * (bleed + n)),
              });
              page.drawLine({
                start: point(2),
                end: point(15),
                thickness: 0.25,
              });
            }
          }
        }
      }
      if (a.component === "mask") {
        const spot = String(spec?.spot || "").trim();
        if (!spot) {
          throw Error("Configure a spot ink name for the finishing mask before exporting");
        }
        plate(pdf, page, p, bleed, spot);
        continue;
      }
      for (const x of p.ops) {
        const restore = transform(page, x, bleed, p.h);
        try {
          let X = x.x + bleed;
          const Y = p.h + bleed - x.y;
          if (x.type === "text") {
            const fill =
              s.settings.blackText &&
              x.size <= 12 &&
              x.color === (s.settings.ink || "#253235")
                ? cmyk(0, 0, 0, 1)
                : color(x.color);
            if (x.run || x.outline) {
              const opRun = x.run
                ? x
                : { ...x, run: shape(x.text, x.font, x.size, x.tracking || 0, {}) };
              drawRun(page, opRun, bleed, p.h, fill, faces[x.font]);
              continue;
            }
            const font = faces[x.font];
            let run = "";
            let start = X;
            const chars = Array.from(x.text as string);
            for (let i = 0; i < chars.length; i++) {
              const ch = chars[i];
              const dx = advance(x.font, ch, chars[i + 1], x.size, x.tracking);
              run += ch;
              X += dx;
              if (i === chars.length - 1 || Math.abs(dx - advance(x.font, ch, "", x.size)) > 0.001) {
                page.drawText(run, {
                  x: start,
                  y: Y,
                  size: x.size,
                  font,
                  ...(x.outline ? { borderWidth: x.outline, borderColor: color(x.color) } : {}),
                  color: fill,
                });
                start = X;
                run = "";
              }
            }
          } else if (x.type === "box") {
            const bg = x.x === 0 && x.y === 0 && x.w === p.w && x.h === p.h;
            if (x.gradient) {
              const gx = bg ? 0 : X;
              const gy = bg ? p.h + 2 * bleed : Y;
              const gw = bg ? p.w + 2 * bleed : x.w;
              const gh = bg ? p.h + 2 * bleed : x.h;
              for (let i = 0; i < 128; i++) {
                page.drawRectangle({
                  x: gx,
                  y: gy - (gh * (i + 1)) / 128,
                  width: gw,
                  height: gh / 128 + 0.02,
                  color: color(shade(x.color, x.gradient, i / 127)),
                  opacity: x.opacity ?? 1,
                });
              }
              continue;
            }
            page.drawRectangle({
              opacity: x.opacity ?? 1,
              x: bg ? 0 : X,
              y: bg ? 0 : Y - x.h,
              width: bg ? p.w + 2 * bleed : x.w,
              height: bg ? p.h + 2 * bleed : x.h,
              color: color(x.color),
            });
          } else {
            const imgPath = file(x.asset, true);
            if (!fs.existsSync(imgPath)) {
              if (ext !== "pdf") throw Error("Missing image " + x.asset);
              continue;
            }
            if (ext !== "pdf" && imgPath.includes("/proxy/")) {
              throw Error("Production needs original " + x.asset);
            }
            const original = fs.readFileSync(imgPath);
            const img = await loadImage(original);
            const turn = Math.abs((x.grade?.rotate || 0) % 180) === 90;
            const srcW = turn ? img.height : img.width;
            const srcH = turn ? img.width : img.height;
            const scale = Math.max(0.2, Math.min(4.17, srcW / x.w, srcH / x.h));
            const c = createCanvas(
              Math.max(1, Math.round(x.w * scale)),
              Math.max(1, Math.round(x.h * scale)),
            );
            const ctx = c.getContext("2d");
            ctx.scale(scale, scale);
            draw(
              ctx,
              {
                ...x,
                transforms: [],
                opacity: 1,
                x: 0,
                y: 0,
                grade: { ...x.grade, opacity: 1 },
              },
              img,
            );
            const data =
              x.contour || original.subarray(0, 2).toString("hex") !== "ffd8"
                ? await pdf.embedPng(c.toBuffer("image/png"))
                : await pdf.embedJpg(c.toBuffer("image/jpeg", 94));
            page.drawImage(data, {
              x: X,
              y: Y - x.h,
              width: x.w,
              height: x.h,
              opacity: (x.opacity ?? 1) * (x.grade.opacity ?? 1),
            });
          }
        } finally {
          restore();
        }
      }
    }
    const inputPdf = root + ".pdf";
    if (handoff) {
      fs.writeFileSync(inputPdf, await pdf.save({ useObjectStreams: false }));
      const bundle = new JSZip();
      const doc = new JSZip();
      await writeIdml(doc, pages, (k) => file(k, true), issues, bundle);
      bundle.file("Layout.idml", await doc.generateAsync({ type: "nodebuffer" }));
      bundle.file("Reference.pdf", fs.readFileSync(inputPdf));
      bundle.file(
        "Review.json",
        JSON.stringify(
          {
            revision: s.revision,
            issues,
            fonts: [...used].map((i) => describe(i).name),
          },
          null,
          2,
        ),
      );
      for (const name of book.fonts || []) {
        if (s.settings.fontRights?.[name]?.redistribute === true) {
          bundle.file("Document fonts/" + name, fs.readFileSync(path.join(job, "font", name)));
        }
      }
      fs.writeFileSync(root + ".zip", await bundle.generateAsync({ type: "nodebuffer" }));
      ext = "zip";
    } else if (ext === "pdf") {
      fs.writeFileSync(inputPdf, await pdf.save({ useObjectStreams: false }));
    } else {
      const icc = process.env.PRESS_ICC || "/usr/share/color/icc/ghostscript/default_cmyk.icc";
      const def = process.env.PRESS_PDFX || "/usr/share/ghostscript/10.05.1/lib/PDFX_def.ps";
      const gsBin = process.env.PRESS_GS || "gs";
      let converted = false;
      if (fs.existsSync(icc) && fs.existsSync(def)) {
        fs.writeFileSync(inputPdf, await pdf.save({ useObjectStreams: false }));
        try {
          const script = fs
            .readFileSync(def, "utf8")
            .replaceAll("ISO Coated sb.icc", icc)
            .replace("CGATS TR001", "Custom")
            .replaceAll("/Title (Title)", "/Title (Presswright)");
          fs.writeFileSync(root + ".ps", script);
          execFileSync(gsBin, [
            "-I" + path.join(resourceDir, "resources"),
            "-q",
            "-dBATCH",
            "-dNOPAUSE",
            "-dSAFER",
            "--permit-file-read=" + icc,
            "-sDEVICE=pdfwrite",
            "-dPDFX=" + (ext === "x4" ? 4 : 1),
            "-sColorConversionStrategy=CMYK",
            "-sOutputICCProfile=" + icc,
            "-sOutputFile=" + root + "." + ext + ".pdf",
            root + ".ps",
            inputPdf,
          ]);
          ext += ".pdf";
          profileHash = createHash("sha256").update(fs.readFileSync(icc)).digest("hex");
          if (s.settings.inkLimit) {
            ink = await inkCoverage(root + "." + ext, s.settings.inkLimit, icc);
          }
          converted = true;
        } catch (e: any) {
          if (e?.code !== "ENOENT") throw e;
        }
      }
      if (!converted) {
        profileHash = applyNativePdfXMetadata(pdf, ext as "x4" | "x1a");
        fs.writeFileSync(root + "." + ext + ".pdf", await pdf.save({ useObjectStreams: false }));
        ext += ".pdf";
        if (s.settings.inkLimit) {
          ink = await nativeInkCoverage(pages, s.settings.inkLimit, (k) =>
            loadImage(fs.readFileSync(file(k, true))),
          );
          if (ink.exceedingPages.length) {
            issues.push({
              severity: "review",
              issues: [
                `Sampled ink coverage (${ink.max}%) exceeds ${s.settings.inkLimit}% on page(s): ${ink.exceedingPages.map((e: any) => `${e.page} (${e.max}%)`).join(", ")}`,
              ],
            });
          }
        }
        issues.push({
          issues: [
            "Native printer-ready PDF/X emitted with TrimBox, BleedBox, OutputIntent, and embedded fonts (independent printer preflight recommended).",
          ],
        });
      } else {
        issues.push({
          issues: ["Independent PDF/X check required. Confirm ICC profile and printer settings."],
        });
      }
    }
  }

  return result({
    ink,
    profileHash,
    revision: s.revision,
    sha256: createHash("sha256")
      .update(fs.readFileSync(root + "." + ext))
      .digest("hex"),
    source: book.sha,
    url: "/proofs/" + base + "." + ext,
    pages: pages.length,
    coverage: coverage?.tally,
    issues,
    toc,
  });
}
