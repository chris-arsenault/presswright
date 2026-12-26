import { instantiate } from "./templates";
import Hypher from "hypher";
import english from "hyphenation.en-us";
const hyphenator = new Hypher(english);
import { surface, correct, needsPixelGrade } from "./geometry";
import { lineRegion, lineRegions, transformPoint } from "./contour";
import {
  describe,
  outline,
  registerFaces,
  measureRun,
  shape,
  type Recipe,
} from "./typography";
import { parse } from "opentype.js/dist/opentype.mjs";
export const names = [
  "Lora_400Regular.ttf",
  "Lora_700Bold.ttf",
  "Lora_400Regular_Italic.ttf",
  "DejaVuSerif.ttf",
  "DejaVuSans.ttf",
  "Lora_700Bold_Italic.ttf",
];
export let fonts: any[] = [];
export function init(bytes: ArrayBuffer[]) {
  registerFaces(bytes);
  widths.clear();
  pairs.clear();
  glyphs.clear();
  fonts = bytes.map((b) => parse(b));
}
export type Page = {
  w: number;
  h: number;
  folio?: number;
  generated?: string;
  owners?: Record<string, number>;
  occupied?: number;
  reserved?: number;
  master?: string;
  focus?: string;
  ops: any[];
  issues: string[];
  id: string;
  index: number;
};
export const defaults = {
  w: 504,
  h: 684,
  margin: 49,
  size: 11.8,
  leading: 1.5,
  ink: "#253235",
  paper: "#fffcf5",
  accent: "#923f30",
  height: 252,
  wrap: "block",
  noteMode: "inline",
  font: 0,
  bleed: 9,
  gutter: 0,
  start: "any",
  separation: 18,
  printPaper: false,
  align: "left",
  gap: 0.58,
  indent: 0,
  grid: 0,
  minLines: 2,
  floatWidth: 0.46,
  ppi: 300,
  headerStyle: "classic",
  sectionBreak: "heading",
};

export type RunningConfig = {
  preset: string;
  versoLeft: string;
  versoCenter: string;
  versoRight: string;
  rectoLeft: string;
  rectoCenter: string;
  rectoRight: string;
  rule: boolean;
  ruleColor?: string;
  ruleWidth?: number;
  size: number;
  font?: number;
  color?: string;
  tracking?: number;
  uppercase: boolean;
  suppressOnOpener?: boolean;
  folioStyle?: "arabic" | "roman" | "roman-lower" | "none";
};

export type PageBackgroundSpec = {
  mode: "none" | "solid" | "gradient" | "image";
  color?: string;
  gradientTo?: string;
  image?: string;
  opacity?: number;
  wash?: string;
  washOpacity?: number;
  zoom?: number;
  x?: number;
  y?: number;
  brightness?: number;
  contrast?: number;
  saturate?: number;
  border?: "none" | "single" | "double" | "inset";
  borderColor?: string;
  borderWidth?: number;
  borderInset?: number;
  print?: boolean;
};

export type ChapterHeaderSpec = {
  enabled?: boolean;
  showKind?: boolean;
  kindPosition?: "above" | "below";
  kindSize?: number;
  kindFont?: number;
  kindColor?: string;
  kindTracking?: number;
  kindUppercase?: boolean;
  titleFont?: number;
  titleSize?: number;
  titleColor?: string;
  titleAlign?: "left" | "center" | "right";
  offsetY?: number;
  topRule?: boolean;
  bottomRule?: boolean;
  ruleColor?: string;
  ruleThickness?: number;
  ruleWidthPct?: number;
  ornament?: string;
  bannerColor?: string;
  bannerOpacity?: number;
  bannerImage?: string;
  bannerPadding?: number;
  spaceAfter?: number;
};

export function defaultBackgroundSpec(): PageBackgroundSpec {
  return {
    mode: "solid",
    color: "#f6f0e2",
    gradientTo: "#e7dec8",
    image: "",
    opacity: 0.35,
    wash: "#fffcf5",
    washOpacity: 0.45,
    zoom: 1,
    x: 0.5,
    y: 0.5,
    brightness: 1,
    contrast: 1,
    saturate: 1,
    border: "none",
    borderColor: "#923f30",
    borderWidth: 0.75,
    borderInset: 24,
    print: true,
  };
}

export function defaultChapterHeaderSpec(): ChapterHeaderSpec {
  return {
    enabled: true,
    showKind: true,
    kindPosition: "above",
    kindSize: 8,
    kindFont: 1,
    kindColor: "",
    kindTracking: 1.2,
    kindUppercase: true,
    titleFont: 1,
    titleSize: 28,
    titleColor: "",
    titleAlign: "left",
    offsetY: 0,
    topRule: false,
    bottomRule: false,
    ruleColor: "",
    ruleThickness: 0.75,
    ruleWidthPct: 100,
    ornament: "",
    bannerColor: "",
    bannerOpacity: 0.14,
    bannerImage: "",
    bannerPadding: 14,
    spaceAfter: 14,
  };
}

export const CHAPTER_HEADER_PRESETS = [
  "classic",
  "centered",
  "ruled",
  "editorial",
  "minimal",
  "compact",
  "none",
] as const;

export const RUNNING_HEADER_PRESETS: Record<string, Omit<RunningConfig, "preset">> = {
  classic: {
    versoLeft: "{runningTitle}",
    versoCenter: "",
    versoRight: "{section}",
    rectoLeft: "{runningTitle}",
    rectoCenter: "",
    rectoRight: "{section}",
    rule: true,
    size: 7.4,
    uppercase: true,
  },
  "book-and-chapter": {
    versoLeft: "{book}",
    versoCenter: "",
    versoRight: "",
    rectoLeft: "",
    rectoCenter: "",
    rectoRight: "{title}",
    rule: true,
    size: 7.5,
    uppercase: true,
  },
  centered: {
    versoLeft: "",
    versoCenter: "{book}",
    versoRight: "",
    rectoLeft: "",
    rectoCenter: "{section}",
    rectoRight: "",
    rule: true,
    size: 7.5,
    uppercase: true,
  },
  editorial: {
    versoLeft: "{volume}",
    versoCenter: "",
    versoRight: "",
    rectoLeft: "",
    rectoCenter: "",
    rectoRight: "{title}",
    rule: false,
    size: 7.8,
    uppercase: false,
  },
  minimal: {
    versoLeft: "{shortTitle}",
    versoCenter: "",
    versoRight: "",
    rectoLeft: "",
    rectoCenter: "",
    rectoRight: "{section}",
    rule: false,
    size: 7.2,
    uppercase: true,
  },
  none: {
    versoLeft: "",
    versoCenter: "",
    versoRight: "",
    rectoLeft: "",
    rectoCenter: "",
    rectoRight: "",
    rule: false,
    size: 7.4,
    uppercase: true,
  },
};

export const RUNNING_FOOTER_PRESETS: Record<string, Omit<RunningConfig, "preset">> = {
  "centered-folio": {
    versoLeft: "",
    versoCenter: "{folio}",
    versoRight: "",
    rectoLeft: "",
    rectoCenter: "{folio}",
    rectoRight: "",
    rule: true,
    size: 9,
    uppercase: false,
    folioStyle: "arabic",
  },
  "outer-folio": {
    versoLeft: "{folio}",
    versoCenter: "",
    versoRight: "",
    rectoLeft: "",
    rectoCenter: "",
    rectoRight: "{folio}",
    rule: false,
    size: 9,
    uppercase: false,
    folioStyle: "arabic",
  },
  "folio-with-section": {
    versoLeft: "{folio}",
    versoCenter: "",
    versoRight: "{book}",
    rectoLeft: "{section}",
    rectoCenter: "",
    rectoRight: "{folio}",
    rule: true,
    size: 8.2,
    uppercase: false,
    folioStyle: "arabic",
  },
  "minimal-folio": {
    versoLeft: "",
    versoCenter: "{folio}",
    versoRight: "",
    rectoLeft: "",
    rectoCenter: "{folio}",
    rectoRight: "",
    rule: false,
    size: 8.5,
    uppercase: false,
    folioStyle: "arabic",
  },
  none: {
    versoLeft: "",
    versoCenter: "",
    versoRight: "",
    rectoLeft: "",
    rectoCenter: "",
    rectoRight: "",
    rule: false,
    size: 9,
    uppercase: false,
    folioStyle: "none",
  },
};

export function toRoman(num: number): string {
  if (!Number.isFinite(num) || num <= 0) return String(num);
  const table: Array<[number, string]> = [
    [1000, "M"],
    [900, "CM"],
    [500, "D"],
    [400, "CD"],
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let n = Math.floor(num);
  let out = "";
  for (const [val, sym] of table) {
    while (n >= val) {
      out += sym;
      n -= val;
    }
  }
  return out;
}

export function resolveRunningHeader(raw: any): RunningConfig {
  if (!raw) return { preset: "classic", ...RUNNING_HEADER_PRESETS.classic };
  if (typeof raw === "string") {
    const preset = RUNNING_HEADER_PRESETS[raw] ? raw : "classic";
    return { preset, ...RUNNING_HEADER_PRESETS[preset] };
  }
  const preset =
    typeof raw.preset === "string" && RUNNING_HEADER_PRESETS[raw.preset]
      ? raw.preset
      : "classic";
  return {
    preset: raw.preset || preset,
    ...RUNNING_HEADER_PRESETS[preset],
    ...raw,
  };
}

export function resolveRunningFooter(raw: any): RunningConfig {
  if (!raw) return { preset: "centered-folio", ...RUNNING_FOOTER_PRESETS["centered-folio"] };
  if (typeof raw === "string") {
    const preset = RUNNING_FOOTER_PRESETS[raw] ? raw : "centered-folio";
    return { preset, ...RUNNING_FOOTER_PRESETS[preset] };
  }
  const preset =
    typeof raw.preset === "string" && RUNNING_FOOTER_PRESETS[raw.preset]
      ? raw.preset
      : "centered-folio";
  return {
    preset: raw.preset || preset,
    ...RUNNING_FOOTER_PRESETS[preset],
    ...raw,
  };
}

export function renderRunningToken(
  tpl: string,
  ctx: {
    book?: string;
    volume?: string;
    section?: string;
    title?: string;
    shortTitle?: string;
    runningTitle?: string;
    kind?: string;
    folio: number;
    folioStyle?: "arabic" | "roman" | "roman-lower" | "none";
    uppercase?: boolean;
  },
): string {
  if (!tpl) return "";
  const folioText =
    ctx.folioStyle === "none"
      ? ""
      : ctx.folioStyle === "roman"
        ? toRoman(ctx.folio)
        : ctx.folioStyle === "roman-lower"
          ? toRoman(ctx.folio).toLowerCase()
          : String(ctx.folio);
  const replaced = tpl
    .replace(/\{book\}/g, ctx.book || ctx.runningTitle || ctx.volume || "")
    .replace(/\{volume\}/g, ctx.volume || "")
    .replace(/\{section\}/g, ctx.section || ctx.volume || "")
    .replace(/\{title\}/g, ctx.title || "")
    .replace(/\{shortTitle\}/g, ctx.shortTitle || ctx.title || "")
    .replace(/\{runningTitle\}/g, ctx.runningTitle || ctx.book || ctx.title || "")
    .replace(/\{kind\}/g, (ctx.kind || "").replace(/[-_]/g, " "))
    .replace(/\{folioRomanLower\}/g, toRoman(ctx.folio).toLowerCase())
    .replace(/\{folioRoman\}/g, toRoman(ctx.folio))
    .replace(/\{folio\}/g, folioText)
    .trim();
  return (ctx.uppercase ? replaced.toUpperCase() : replaced).slice(0, 44);
}
const isInlineRole = (role?: string) =>
  role === "inline" || role === "plate-inline";
function cascade(d: any, s: any) {
  const v =
    d.printVolume ?? s.orders?.findIndex((l: string[]) => l.includes(d.id));
  const {
    sectionStyles,
    volumeStyles,
    covers,
    backgrounds,
    chapterHeaders,
    runningHeaders,
    runningFooters,
    ...settings
  } = s.settings || {};
  void covers;
  void backgrounds;
  void chapterHeaders;
  void runningHeaders;
  void runningFooters;
  const volStyle = volumeStyles?.[v];
  const secStyle = sectionStyles?.[d.group_id || d.group];
  const templates = s.templates || {};
  const workDesign = s.design?.[d.id];
  return [
    ["Default", defaults],
    ["Source", d.slots?.[0]?.role === "plate" ? { wrap: "plate" } : {}],
    ["Publication", settings.template ? templates[settings.template] : undefined],
    ["Publication", settings],
    ["Volume", volStyle?.template ? templates[volStyle.template] : undefined],
    ["Volume", volStyle],
    ["Section", secStyle?.template ? templates[secStyle.template] : undefined],
    ["Section", secStyle],
    ["Kind", templates[d.kind]],
    ["Template", templates[workDesign?.template]],
    ["Work", workDesign],
  ] as const;
}
export function styleSources(d: any, s: any) {
  const out: Record<string, string> = {};
  for (const [name, values] of cascade(d, s))
    for (const key of Object.keys(values || {})) out[key] = name;
  return out;
}
const q = (n: number) => Math.round(n * 1000) / 1000;

export function style(d: any, s: any): any {
  const result: any = Object.assign({}, ...cascade(d, s).map((row) => row[1]));
  const lib = s?.settings || {};
  if (result.backgroundTemplate && lib.backgrounds?.[result.backgroundTemplate]) {
    result.backgroundSpec = {
      ...lib.backgrounds[result.backgroundTemplate],
      ...(result.backgroundSpec || {}),
    };
  }
  if (result.chapterHeaderTemplate && lib.chapterHeaders?.[result.chapterHeaderTemplate]) {
    result.chapterHeader = {
      ...lib.chapterHeaders[result.chapterHeaderTemplate],
      ...(result.chapterHeader || {}),
    };
  }
  if (result.runningHeaderTemplate && lib.runningHeaders?.[result.runningHeaderTemplate]) {
    result.runningHeader = {
      ...lib.runningHeaders[result.runningHeaderTemplate],
      ...(typeof result.runningHeader === "object" ? result.runningHeader : {}),
    };
  }
  if (result.runningFooterTemplate && lib.runningFooters?.[result.runningFooterTemplate]) {
    result.runningFooter = {
      ...lib.runningFooters[result.runningFooterTemplate],
      ...(typeof result.runningFooter === "object" ? result.runningFooter : {}),
    };
  }
  if (result.layers?.length)
    result.layers = instantiate(result.layers, d, result, measure);
  return result;
}
const clean = (v: string) =>
  v
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\[\[([^|\]]+\|)?([^\]]+)\]\]/g, "$2")
    .replace(/^#+\s*|\*+|`/g, "")
    .trim();
const widths = new Map<string, number>();
const pairs = new Map<string, number>(),
  glyphs = new Map<string, any>();
function glyph(f: number, c: string) {
  const k = f + ":" + c;
  if (!glyphs.has(k)) glyphs.set(k, fonts[f].charToGlyph(c));
  return glyphs.get(k);
}
export function advance(
  f: number,
  c: string,
  next: string,
  size: number,
  tracking = 0,
) {
  const font = fonts[f],
    g = glyph(f, c);
  let kern = 0;
  if (next) {
    const k = f + ":" + c + next;
    if (!pairs.has(k)) {
      const b = glyph(f, next),
        table = font.position.getKerningTables(
          font.position.getDefaultScriptName(),
        );
      pairs.set(
        k,
        table
          ? font.position.getKerningValue(table, g.index, b.index)
          : font.getKerningValue(g, b),
      );
    }
    kern = pairs.get(k)!;
  }
  return (((g.advanceWidth || 0) + kern) * size) / font.unitsPerEm + tracking;
}
function width(t: string, f: number, size: number, tracking = 0) {
  const k = f + ":" + t;
  if (widths.size > 120000) widths.clear();
  if (!widths.has(k)) {
    const chars = Array.from(t);
    widths.set(
      k,
      chars.reduce((v, c, i) => v + advance(f, c, chars[i + 1], 1), 0),
    );
  }
  return widths.get(k)! * size + tracking * Array.from(t).length;
}
function measure(t: string, limit: number, f: number, size: number, tr = 0) {
  const lines: string[] = [];
  let line = "",
    n = 0;
  const sp = width(" ", f, size, tr);
  for (const word of t.split(/\s+/)) {
    const w = width(word, f, size, tr);
    if (line && n + sp + w > limit) {
      lines.push(line);
      line = "";
      n = 0;
    }
    n += w + (line ? sp : 0);
    line += (line ? " " : "") + word;
  }
  if (line) lines.push(line);
  return lines;
}
function resolveStyledFont(baseFont: number, stars: number): number {
  if (baseFont === 0) {
    return stars >= 3 ? (fonts[5] ? 5 : 1) : stars === 2 ? 1 : 2;
  }
  try {
    const base = describe(baseFont);
    const family = (base.family || "").toLowerCase();
    const wantBold = stars >= 2;
    const wantItalic = stars === 1 || stars >= 3;
    for (let i = 0; i < fonts.length; i++) {
      if (i === baseFont) continue;
      const d = describe(i);
      if ((d.family || "").toLowerCase() !== family) continue;
      const sub = `${d.subfamily || ""} ${d.name || ""}`.toLowerCase();
      const hasBold = /bold|black|heavy|semibold|demi/.test(sub);
      const hasItalic = /italic|oblique/.test(sub);
      if (hasBold === wantBold && hasItalic === wantItalic) return i;
    }
  } catch {
    // keep active typeface if metadata unavailable
  }
  return baseFont;
}

type StyledToken = { text: string; font: number; joinPrev?: boolean };

// Optimize whole paragraphs with a stable tie break. Floats and individually
// sized glyphs have changing measures and use the baseline fitter instead.
function parseInlineWords(raw: string, baseFont: number): StyledToken[] {
  const stripped = raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\[\[([^|\]]+\|)?([^\]]+)\]\]/g, "$2")
    .replace(/^#+\s*|`/g, "");
  const out: StyledToken[] = [];
  let prevEndedSpace = true;
  const pushChunk = (chunk: string, font: number) => {
    if (!chunk) return;
    const startsSpace = /^\s/.test(chunk);
    const endsSpace = /\s$/.test(chunk);
    const parts = chunk.trim().split(/\s+/).filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      out.push({
        text: parts[i],
        font,
        ...(i === 0 && !startsSpace && !prevEndedSpace && out.length > 0
          ? { joinPrev: true }
          : {}),
      });
    }
    if (parts.length) prevEndedSpace = endsSpace;
    else if (/\s/.test(chunk)) prevEndedSpace = true;
  };
  const re = /(\*{1,3})([^*\n]+)\1/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stripped)) !== null) {
    if (m.index > last)
      pushChunk(stripped.slice(last, m.index).replace(/\*+/g, ""), baseFont);
    const styledFont = resolveStyledFont(baseFont, m[1].length);
    pushChunk(m[2], styledFont);
    last = re.lastIndex;
  }
  if (last < stripped.length)
    pushChunk(stripped.slice(last).replace(/\*+/g, ""), baseFont);
  return out;
}
function paragraphBreaks(
  words: string[],
  measure: number,
  indent: number,
  face: number,
  size: number,
  tr: number,
  measureWord = (value: string, _idx: number) => width(value, face, size, tr),
  joinPrev: boolean[] = [],
) {
  const lengths = words.map((w, i) => measureWord(w, i)),
    space = measureWord(" ", -1);
  const cost = new Float64Array(words.length + 1),
    next = new Int32Array(words.length);
  for (let i = words.length - 1; i >= 0; i--) {
    const limit = measure - (i === 0 ? indent : 0);
    cost[i] = Infinity;
    let used = 0;
    for (let j = i; j < Math.min(i + 120, words.length); j++) {
      used += lengths[j] + (j === i || joinPrev[j] ? 0 : space);
      if (j > i && used > limit) break;
      if (j + 1 < words.length && joinPrev[j + 1]) continue;
      const residual = (limit - used) / size;
      const penalty =
        j === words.length - 1
          ? i > 0 && used < limit * 0.22
            ? 18
            : 0
          : residual * residual + 1;
      const score = cost[j + 1] + penalty;
      if (score < cost[i]) {
        cost[i] = score;
        next[i] = j + 1;
      }
    }
    if (!next[i] || !Number.isFinite(cost[i])) {
      let end = i;
      while (end + 1 < words.length && joinPrev[end + 1]) end++;
      next[i] = end + 1;
      cost[i] = cost[end + 1] + 50;
    }
  }
  return next;
}
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export const graphemes = (value: string) =>
  Array.from(segmenter.segment(value), (v) => v.segment);
export const displayText = (body: string) =>
  body
    .split("\n")
    .map((raw) => clean(raw).replace(/\s+/g, " "))
    .join("\n");
export function compose(d: any, s: any): Page[] {
  const t = style(d, s),
    w = +t.w,
    h = +t.h,
    m = +t.margin,
    area = w - 2 * m - t.gutter,
    body = +t.size,
    lead = body * t.leading;
  if (!(
    w >= 230 &&
    h >= 300 &&
    m >= 10 &&
    area > 110 &&
    body >= 6 &&
    body <= 42 &&
    lead >= 6 &&
    lead < h / 3
  ))
    throw Error("Invalid page geometry or type size");
  let p: Page,
    y = 0,
    side = 0,
    floatEnd = 0,
    foot = 0,
    marginY = 0,
    lastImage: any;
  const pages: Page[] = [];
  let exclusions: any[] = [],
    floatFrame: any;
  function box(x: number, y: number, w: number, h: number, color: string) {
    p.ops.push({ type: "box", x: q(x), y: q(y), w: q(w), h: q(h), color });
  }
  function text(
    value: string,
    x: number,
    y: number,
    size: number,
    font = 0,
    color = t.ink,
    part = "",
    tracking = 0,
    recipe?: Recipe,
  ) {
    let line = "",
      face = font;
    const flush = () => {
      if (!line) return;
      const run = recipe
        ? shape(line, face, size, tracking, face === font ? recipe : {})
        : undefined;
      const a = run?.w ?? width(line, face, size, tracking);
      p.ops.push({
        type: "text",
        run,
        text: line,
        x: q(x),
        y: q(y),
        size: q(size),
        font: face,
        color,
        part,
        tracking,
        w: q(a),
      });
      x += a;
      line = "";
    };
    for (const c of value) {
      const f = glyph(font, c).index ? font : glyph(3, c).index ? 3 : 4;
      if (f !== face) {
        flush();
        face = f;
      }
      if (!glyph(f, c).index) p.issues.push("Missing glyph " + c);
      line += c;
    }
    flush();
  }
  function picture(
    asset: string,
    x: number,
    y: number,
    W: number,
    H: number,
    slot = "lead",
  ) {
    const a = {
      type: "image",
      asset: t.renditions?.[slot]?.[asset] || asset,
      candidate: asset,
      credit: t.metadata?.[asset]?.credit,
      protectedAreas: t.metadata?.[asset]?.protectedAreas,
      slot,
      x: q(x),
      y: q(y),
      w: q(W),
      h: q(H),
      offsets: t.placements?.[slot]?.offsets,
      contour: t.placements?.[slot]?.contour,
      clearance: t.placements?.[slot]?.clearance ?? 10,
      grade: {
        ...t.treatment,
        ...t.frames?.[slot],
        ...(t.slotFrames?.[slot]?.[asset] || t.frame?.[asset]),
      },
    };
    p.ops.push(a);
    return a;
  }
  let column = 0,
    left = m,
    columnY = m + 10;
  const pendingFacing: any[] = [];
  const isVerso = () => ((d.firstFolio || 1) + pages.length - 1) % 2 === 0;
  const pageLeftBase = () => (margin > 0 && isVerso() ? m + margin : m);
  function page(flushFacing = true, forceFacing = false) {
    column = 0;
    p = { w, h, id: d.id, index: pages.length, ops: [], issues: [] };
    pages.push(p);
    left = pageLeftBase();
    y = pages.length === 1 && d.incoming ? d.incoming.y : m + 10;
    floatEnd = side = foot = 0;
    if (pages.length === 1 && d.incoming) foot = d.incoming.foot;
    marginY = y - 10;
    lastImage = null;
    floatFrame = null;
    exclusions = (t.layers || []).filter(
      (a: any) =>
        a.exclude && !a.anchor && (a.page || 0) === p.index + (d.offset || 0),
    );
    box(0, 0, w, h, t.paper);
    p.ops[0].proofOnly = !t.printPaper;
    const bgSpec: PageBackgroundSpec | undefined = t.backgroundSpec;
    if (bgSpec && bgSpec.mode !== "none") {
      const bleedW = w + 2 * t.bleed;
      const bleedH = h + 2 * t.bleed;
      const printBg = bgSpec.print ?? true;
      if (bgSpec.mode === "solid" && bgSpec.color) {
        box(-t.bleed, -t.bleed, bleedW, bleedH, bgSpec.color);
        p.ops.at(-1).proofOnly = !printBg;
      } else if (bgSpec.mode === "gradient" && bgSpec.color) {
        box(-t.bleed, -t.bleed, bleedW, bleedH, bgSpec.color);
        const gradOp = p.ops.at(-1);
        gradOp.gradient = bgSpec.gradientTo || t.paper;
        gradOp.proofOnly = !printBg;
      } else if (bgSpec.mode === "image" && bgSpec.image) {
        const bgImg = picture(
          bgSpec.image,
          -t.bleed,
          -t.bleed,
          bleedW,
          bleedH,
          "background",
        );
        bgImg.grade = {
          ...(bgImg.grade || {}),
          opacity: bgSpec.opacity ?? 1,
          zoom: bgSpec.zoom ?? 1,
          x: bgSpec.x ?? 0.5,
          y: bgSpec.y ?? 0.5,
          brightness: bgSpec.brightness ?? 1,
          contrast: bgSpec.contrast ?? 1,
          saturate: bgSpec.saturate ?? 1,
        };
      }
      if (bgSpec.wash && (bgSpec.washOpacity ?? 0) > 0) {
        box(-t.bleed, -t.bleed, bleedW, bleedH, bgSpec.wash);
        const washOp = p.ops.at(-1);
        washOp.opacity = Math.max(0, Math.min(0.95, bgSpec.washOpacity ?? 0));
        washOp.proofOnly = !printBg;
      }
      if (bgSpec.border && bgSpec.border !== "none") {
        const inset = Math.max(8, Math.min(Math.min(w, h) * 0.25, bgSpec.borderInset ?? 22));
        const bw = Math.max(0.3, Math.min(8, bgSpec.borderWidth ?? 0.75));
        const bc = bgSpec.borderColor || t.accent;
        const drawFrame = (ins: number, thickness: number) => {
          const fw = w - 2 * ins;
          const fh = h - 2 * ins;
          if (fw <= 10 || fh <= 10) return;
          box(ins, ins, fw, thickness, bc);
          box(ins, h - ins - thickness, fw, thickness, bc);
          box(ins, ins, thickness, fh, bc);
          box(w - ins - thickness, ins, thickness, fh, bc);
        };
        drawFrame(inset, bw);
        if (bgSpec.border === "double") {
          drawFrame(inset + bw + 3.5, Math.max(0.35, bw * 0.65));
        } else if (bgSpec.border === "inset") {
          drawFrame(inset + 6, Math.max(0.35, bw * 0.5));
        }
      }
    } else if (t.background) {
      picture(
        t.background,
        -t.bleed,
        -t.bleed,
        w + 2 * t.bleed,
        h + 2 * t.bleed,
        "background",
      );
    }
    const runHeader = resolveRunningHeader(t.runningHeader);
    const runFooter = resolveRunningFooter(t.runningFooter);
    const suppressHeader =
      (t.suppressOpener || runHeader.suppressOnOpener) &&
      !d.continuation &&
      pages.length === 1;
    const curFolio = (d.firstFolio || 1) + pages.length - 1;
    const versoNow = curFolio % 2 === 0;
    const runCtx = {
      book: t.runningTitle ?? d.bookTitle ?? d.runningTitle ?? "",
      volume: d.volumeTitle || "",
      section: d.group || d.volumeTitle || "",
      title: d.heading || d.title || "",
      shortTitle: t.shortTitle || d.title || "",
      runningTitle: t.runningTitle ?? d.runningTitle ?? "",
      kind: d.kind || "",
      folio: curFolio,
      folioStyle: runFooter.folioStyle,
    };
    const emitRunningSlot = (
      role: "header" | "footer",
      slot: "left" | "center" | "right",
      versoTpl: string,
      rectoTpl: string,
      cfg: RunningConfig,
      yPos: number,
      fontIdx: number,
      color: string,
      tracking: number,
    ) => {
      if (!versoTpl && !rectoTpl) return;
      const tpl = versoNow ? versoTpl : rectoTpl;
      const val = renderRunningToken(tpl, {
        ...runCtx,
        folioStyle: cfg.folioStyle,
        uppercase: cfg.uppercase,
      });
      const hasFolio =
        versoTpl.includes("{folio") || rectoTpl.includes("{folio");
      const sz = cfg.size || (role === "header" ? 7.4 : 9);
      const tw = val ? width(val, fontIdx, sz, tracking) : 0;
      const xPos =
        slot === "left"
          ? m
          : slot === "right"
            ? w - m - t.gutter - tw
            : w / 2 - tw / 2;
      if (val) {
        text(
          val,
          xPos,
          yPos,
          sz,
          fontIdx,
          color,
          hasFolio ? "folio" : "",
          tracking,
        );
        const op = p.ops.at(-1);
        if (op) {
          op.runningRole = role;
          op.runningSlot = slot;
          op.runningTemplate = {
            verso: versoTpl,
            recto: rectoTpl,
            uppercase: !!cfg.uppercase,
            folioStyle: cfg.folioStyle,
            m,
            gutter: t.gutter || 0,
            ctx: {
              book: runCtx.book,
              volume: runCtx.volume,
              section: runCtx.section,
              title: runCtx.title,
              shortTitle: runCtx.shortTitle,
              runningTitle: runCtx.runningTitle,
              kind: runCtx.kind,
            },
          };
        }
      } else if (versoTpl || rectoTpl) {
        // Reserve a template-bound placeholder op so volume.ts can populate on verso/recto flip.
        p.ops.push({
          type: "text",
          text: "",
          x: q(xPos),
          y: q(yPos),
          size: q(sz),
          font: fontIdx,
          color,
          part: hasFolio ? "folio" : "",
          tracking,
          w: 0,
          runningRole: role,
          runningSlot: slot,
          runningTemplate: {
            verso: versoTpl,
            recto: rectoTpl,
            uppercase: !!cfg.uppercase,
            folioStyle: cfg.folioStyle,
            m,
            gutter: t.gutter || 0,
            ctx: {
              book: runCtx.book,
              volume: runCtx.volume,
              section: runCtx.section,
              title: runCtx.title,
              shortTitle: runCtx.shortTitle,
              runningTitle: runCtx.runningTitle,
              kind: runCtx.kind,
            },
          },
        });
      }
    };
    if (!suppressHeader && runHeader.preset !== "none") {
      const hFontLeft = runHeader.font ?? 1;
      const hFontRight = runHeader.font ?? 0;
      const hColorLeft = runHeader.color || t.accent;
      const hColorRight = runHeader.color || t.ink;
      const hTrackLeft = runHeader.tracking ?? (runHeader.uppercase ? 1.1 : 0.2);
      const hTrackRight = runHeader.tracking ?? (runHeader.uppercase ? 0.7 : 0.1);
      emitRunningSlot(
        "header",
        "left",
        runHeader.versoLeft,
        runHeader.rectoLeft,
        runHeader,
        29,
        hFontLeft,
        hColorLeft,
        hTrackLeft,
      );
      emitRunningSlot(
        "header",
        "center",
        runHeader.versoCenter,
        runHeader.rectoCenter,
        runHeader,
        29,
        hFontLeft,
        hColorLeft,
        runHeader.tracking ?? (runHeader.uppercase ? 0.9 : 0.2),
      );
      emitRunningSlot(
        "header",
        "right",
        runHeader.versoRight,
        runHeader.rectoRight,
        runHeader,
        29,
        hFontRight,
        hColorRight,
        hTrackRight,
      );
      if (runHeader.rule)
        box(m, 38, area, runHeader.ruleWidth ?? 0.55, runHeader.ruleColor || t.accent);
    }
    if (runFooter.preset !== "none") {
      const fFont = runFooter.font ?? 0;
      const fColor = runFooter.color || t.accent;
      const fTrack = runFooter.tracking ?? 0;
      if (runFooter.rule)
        box(m, h - 34, area, runFooter.ruleWidth ?? 0.45, runFooter.ruleColor || t.accent);
      emitRunningSlot(
        "footer",
        "left",
        runFooter.versoLeft,
        runFooter.rectoLeft,
        runFooter,
        h - 17,
        fFont,
        fColor,
        fTrack,
      );
      emitRunningSlot(
        "footer",
        "center",
        runFooter.versoCenter,
        runFooter.rectoCenter,
        runFooter,
        h - 17,
        fFont,
        fColor,
        fTrack,
      );
      emitRunningSlot(
        "footer",
        "right",
        runFooter.versoRight,
        runFooter.rectoRight,
        runFooter,
        h - 17,
        fFont,
        fColor,
        fTrack,
      );
    }
    if (pages.length > 1 && t.repeatHeading) {
      text(t.shortTitle || d.title, left, y + 10, 10, 1, t.ink, "");
      y += 20;
    }
    columnY = y;
    for (const op of p.ops) op.furniture = true;
    if (flushFacing && (forceFacing || !isVerso()) && pendingFacing.length) {
      const remaining: any[] = [];
      let placed = 0;
      for (const item of pendingFacing) {
        if (
          remaining.length ||
          ((placed > 0 || y > columnY) && y + item.height > h - m - foot)
        ) {
          remaining.push(item);
          continue;
        }
        const from = p.ops.length;
        const nx = left;
        const ny = y;
        box(nx, ny, item.nw, item.height, item.spec.paper || "#ede7d9");
        p.ops.at(-1).opacity = item.spec.opacity ?? 1;
        box(nx, ny, 1.6, item.height, t.accent);
        drawNoteLines(
          item.richLines,
          nx + 8,
          ny + 13,
          item.lh,
          item.fs,
          item.face,
          item.spec.color || t.ink,
          item.n.id,
        );
        for (const op of p.ops.slice(from)) op.note = item.n.id;
        y += item.height + 10;
        placed++;
        if (item.nw > avail) columnY = Math.max(columnY, y);
      }
      pendingFacing.splice(0, pendingFacing.length, ...remaining);
    }
  }
  function advanceRegion() {
    if (column + 1 >= columns) return page();
    column++;
    left = pageLeftBase() + column * (avail + channel);
    y = columnY;
    side = 0;
    floatEnd = 0;
    lastImage = null;
    floatFrame = null;
  }
  const ensure = (height: number) => {
    if (y + height > h - m - foot) advanceRegion();
    if (y + height > h - m - foot && height <= h - 2 * m - 10) page();
  };
  const margin =
    t.noteMode === "margin" ||
    d.notes.some((n: any) => n.display === "margin") ||
    Object.values(t.notes || {}).some(
      (q: any) => q.mode === "margin" || q.fallbacks?.includes("margin"),
    )
      ? Math.min(102, area * 0.32)
      : 0;
  const columns = Math.max(1, Math.min(6, Math.floor(t.columns || 1))),
    channel = t.channel ?? 14;
  const rawAvail = (area - margin - channel * (columns - 1)) / columns;
  const avail = Math.max(48, rawAvail);
  page();
  if (rawAvail < 48) p!.issues.push("Column measure too narrow");
  const mountedSlots = new Set<string>();
  const collect = (layers: any[]) => {
    for (const a of layers) {
      if (a.slot) mountedSlots.add(a.slot);
      collect(a.children || []);
    }
  };
  collect(t.layers || []);
  const img = mountedSlots.has("lead")
    ? undefined
    : t.image ||
      (!isInlineRole(d.slots?.[0]?.role)
        ? d.slots[0]?.asset || d.art[0]
        : undefined);
  let floatLeft = false;
  if (!d.continuation) {
    if (["inner", "outer"].includes(t.wrap))
      t.wrap =
        ((d.firstFolio || 1) % 2 === 1) === (t.wrap === "inner")
          ? "left"
          : "right";
    if (img && t.wrap !== "hidden" && !t.omit?.lead) {
      const ht = Math.min(h * 0.52, +t.height);
      if (t.wrap === "none") {
        const spec = t.placements?.lead || {};
        lastImage = picture(
          img,
          spec.x ?? left,
          spec.y ?? y,
          spec.w || avail,
          spec.h || ht,
        );
      } else if (t.wrap === "margin") {
        const width = Math.min(m - 10, t.placements?.lead?.w || m - 10);
        if (width < 20)
          p!.issues.push("Missing margin space · increase outer margin");
        lastImage = picture(img, w - m + 4, y, Math.max(1, width), ht);
      } else if (t.wrap === "crossover") {
        for (const half of [0, 1]) {
          const op: any = picture(
            img,
            -t.bleed,
            -t.bleed,
            w + 2 * t.bleed,
            h + 2 * t.bleed,
          );
          op.half = half;
          op.overlap = t.bleed + (t.crossover || 0);
          page();
        }
      } else if (t.wrap === "background") {
        lastImage = picture(
          img,
          -t.bleed,
          -t.bleed,
          w + 2 * t.bleed,
          h + 2 * t.bleed,
        );
        p!.ops.splice(1, 0, p!.ops.pop());
      } else if (t.wrap === "inset") {
        const spec = t.placements?.lead || {};
        lastImage = picture(
          img,
          spec.x ?? m,
          spec.y ?? y + 72,
          spec.w || avail * 0.45,
          ht,
        );
        exclusions.push(lastImage);
      } else if (t.wrap === "plate") {
        picture(img, -t.bleed, -t.bleed, w + 2 * t.bleed, h + 2 * t.bleed);
        page();
      } else if (t.wrap === "right" || t.wrap === "left") {
        floatLeft = t.wrap === "left";
        side = avail * t.floatWidth;
        floatEnd = y + ht + 10;
        lastImage = picture(
          img,
          floatLeft ? left : left + avail - side + 10,
          y,
          side - 10,
          ht,
        );
      } else {
        const edge = t.wrap === "bleed";
        lastImage = picture(
          img,
          edge ? -t.bleed : left,
          y,
          edge ? w + 2 * t.bleed : avail,
          ht,
        );
        y += ht + 22;
      }
    }
    if (side && lastImage) floatFrame = lastImage;
    if (!img && !mountedSlots.has("lead") && t.imageRequired)
      p!.issues.push("Missing lead art");
    const sectionBreak = d.incoming ? t.sectionBreak || "heading" : "heading";
    const chSpec: ChapterHeaderSpec | undefined = t.chapterHeader;
    const headerStyle = t.headerStyle || "classic";
    const titleOffset = Math.max(
      0,
      Math.min(h * 0.45, Number(t.titleOffsetY ?? chSpec?.offsetY ?? 0)),
    );
    if (titleOffset > 0 && !d.incoming) y += titleOffset;

    if (d.incoming && sectionBreak === "none") {
      // Seamless continuation: no divider or heading at all.
    } else if (d.incoming && sectionBreak === "space") {
      y += lead;
    } else if (d.incoming && sectionBreak === "ornament") {
      ensure(18);
      const ruleW = Math.min(48, avail * 0.18);
      box(left + (avail - ruleW) / 2, y + 6, ruleW, 0.75, t.accent);
      y += 18;
    } else if (d.incoming && sectionBreak === "compact") {
      const subSize = Math.max(12, Math.min(18, Math.round(body * 1.28)));
      const displayHeading = d.heading || d.title;
      for (const l of measure(displayHeading, avail - side, 1, subSize)) {
        ensure(subSize + 6);
        text(
          l,
          left + (floatLeft && y < floatEnd ? side : 0),
          y + subSize * 0.84,
          subSize,
          1,
          t.ink,
          "title",
        );
        y += subSize * 1.18;
      }
      y += 6;
    } else if (chSpec ? chSpec.enabled !== false : headerStyle !== "none") {
      const rawKind = d.kind.replace(/[-_]/g, " ");
      const kindUppercase = chSpec?.kindUppercase ?? true;
      const label = kindUppercase ? rawKind.toUpperCase() : rawKind;
      const align =
        t.titleAlign ||
        chSpec?.titleAlign ||
        (headerStyle === "centered" ? "center" : "left");
      const showKind =
        t.showKindLabel !== undefined
          ? !!t.showKindLabel
          : chSpec?.showKind !== undefined
            ? !!chSpec.showKind
            : !["minimal", "compact"].includes(headerStyle);
      const kindPos =
        chSpec?.kindPosition ||
        (headerStyle === "editorial" ? "below" : "above");
      const kindSize = chSpec?.kindSize || 8;
      const kindFont = chSpec?.kindFont ?? 1;
      const kindColor = chSpec?.kindColor || t.accent;
      const kindTracking = chSpec?.kindTracking ?? 1.2;
      const showTopRule =
        chSpec?.topRule !== undefined
          ? !!chSpec.topRule
          : t.headerRule !== undefined
            ? !!t.headerRule && headerStyle === "ruled"
            : headerStyle === "ruled";
      const showBottomRule =
        chSpec?.bottomRule !== undefined
          ? !!chSpec.bottomRule
          : t.headerRule !== undefined
            ? !!t.headerRule
            : ["centered", "ruled", "editorial"].includes(headerStyle);
      const ruleColor = chSpec?.ruleColor || t.accent;
      const ruleThick = chSpec?.ruleThickness ?? 0.7;
      const rulePct = Math.max(
        10,
        Math.min(
          100,
          chSpec?.ruleWidthPct ?? (headerStyle === "centered" ? 28 : 100),
        ),
      );
      const titleFont = chSpec?.titleFont ?? 1;
      const titleColor = chSpec?.titleColor || t.ink;
      const titleSize =
        t.titleSize ||
        chSpec?.titleSize ||
        (headerStyle === "compact"
          ? 17
          : headerStyle === "editorial"
            ? 32
            : d.structure === "flow"
              ? 34
              : 25);
      const displayHeading = d.heading || d.title;
      const lineSpan = avail - side;
      const alignX = (tw: number, baseX: number) =>
        align === "center"
          ? baseX + Math.max(0, (lineSpan - tw) / 2)
          : align === "right"
            ? baseX + Math.max(0, lineSpan - tw)
            : baseX;

      const hasBanner = Boolean(chSpec?.bannerColor || chSpec?.bannerImage);
      const bannerPad = hasBanner ? Math.max(4, chSpec?.bannerPadding ?? 12) : 0;
      const headerStartIdx = p!.ops.length;
      const headerStartY = y;
      if (hasBanner) y += bannerPad;

      if (showTopRule) {
        const baseX = left + (floatLeft ? side : 0);
        const rw = (lineSpan * rulePct) / 100;
        box(alignX(rw, baseX), y, rw, ruleThick, ruleColor);
        y += Math.max(7, ruleThick + 6);
      }

      const drawKind = () => {
        if (!showKind || !label) return;
        const baseX = left + (floatLeft ? side : 0);
        const lw = width(label, kindFont, kindSize, kindTracking);
        text(
          label,
          alignX(lw, baseX),
          y + kindSize * 0.75,
          kindSize,
          kindFont,
          kindColor,
          "",
          kindTracking,
        );
        y += Math.max(13, kindSize * 1.9);
      };

      if (kindPos !== "below") drawKind();

      for (const l of measure(displayHeading, lineSpan - bannerPad * 2, titleFont, titleSize)) {
        ensure(titleSize + 6);
        const baseX = left + (floatLeft && y < floatEnd ? side : 0) + bannerPad;
        const innerSpan = Math.max(24, lineSpan - bannerPad * 2);
        const lw = width(l, titleFont, titleSize, 0);
        const tx =
          align === "center"
            ? baseX + Math.max(0, (innerSpan - lw) / 2)
            : align === "right"
              ? baseX + Math.max(0, innerSpan - lw)
              : baseX;
        text(
          l,
          tx,
          y + titleSize * 0.82,
          titleSize,
          titleFont,
          titleColor,
          "title",
        );
        y += titleSize * 1.14;
      }

      if (showBottomRule) {
        const baseX = left + (floatLeft && y < floatEnd ? side : 0);
        const rw = (lineSpan * rulePct) / 100;
        y += 4;
        box(alignX(rw, baseX), y, rw, ruleThick, ruleColor);
        y += Math.max(7, ruleThick + 6);
      }

      if (chSpec?.ornament?.trim()) {
        const orn = chSpec.ornament.trim();
        const baseX = left + (floatLeft ? side : 0);
        const ow = width(orn, 0, 11, 1.5);
        text(orn, alignX(ow, baseX), y + 10, 11, 0, ruleColor, "", 1.5);
        y += 16;
      }

      if (kindPos === "below") drawKind();

      if (hasBanner) {
        y += bannerPad;
        const bx = left + (floatLeft ? side : 0);
        const bh = Math.max(24, y - headerStartY);
        const inserted: any[] = [];
        if (chSpec?.bannerImage) {
          const bImg = picture(chSpec.bannerImage, bx, headerStartY, lineSpan, bh, "background");
          bImg.grade = { ...(bImg.grade || {}), opacity: chSpec.bannerOpacity ?? 0.35 };
          inserted.push(p!.ops.pop());
        }
        if (chSpec?.bannerColor) {
          box(bx, headerStartY, lineSpan, bh, chSpec.bannerColor);
          const bBox = p!.ops.pop();
          bBox.opacity = chSpec.bannerOpacity ?? 0.14;
          inserted.push(bBox);
        }
        p!.ops.splice(headerStartIdx, 0, ...inserted);
      }

      y += chSpec?.spaceAfter ?? (headerStyle === "compact" ? 7 : 13);
    }
    // Prevent column 2 on page 1 from jumping back up over the opener image & heading.
    if (pages.length === 1) columnY = Math.max(columnY, y);
  }
  const noteMode = (n: any) => {
    const spec = t.notes?.[n.id];
    if (spec?.mode) return spec.mode;
    if (spec?.pinned) {
      return (
        ({ margin: "margin", inline: "inline", popout: "overlay" } as any)[
          n.display
        ] || "inline"
      );
    }
    return (
      s.design[d.id]?.noteMode ||
      s.templates[t.template]?.noteMode ||
      s.templates[d.kind]?.noteMode ||
      s.settings?.sectionStyles?.[d.group_id || d.group]?.noteMode ||
      s.settings?.volumeStyles?.[d.printVolume]?.noteMode ||
      ({ margin: "margin", inline: "inline", popout: "overlay" } as any)[
        n.display
      ] ||
      t.noteMode
    );
  };
  function wrapRichNote(raw: string, limit: number, baseFace: number, fs: number): StyledToken[][] {
    const toks = parseInlineWords(raw, baseFace);
    const lines: StyledToken[][] = [];
    let cur: StyledToken[] = [];
    let curW = 0;
    const sp = width(" ", baseFace, fs);
    for (const tok of toks) {
      const tw = width(tok.text, tok.font, fs);
      const gapW = cur.length && !tok.joinPrev ? sp : 0;
      if (cur.length && !tok.joinPrev && curW + gapW + tw > limit) {
        lines.push(cur);
        cur = [{ ...tok, joinPrev: false }];
        curW = tw;
      } else {
        cur.push(tok);
        curW += gapW + tw;
      }
    }
    if (cur.length) lines.push(cur);
    return lines;
  }
  function drawNoteLines(
    richLines: StyledToken[][],
    startX: number,
    startY: number,
    lh: number,
    fs: number,
    baseFace: number,
    color: string,
    noteId: string,
  ) {
    const sp = width(" ", baseFace, fs);
    richLines.forEach((tokens, i) => {
      let cx = startX;
      const cy = startY + i * lh;
      for (let ti = 0; ti < tokens.length; ti++) {
        const tok = tokens[ti];
        if (ti > 0 && !tok.joinPrev) cx += sp;
        text(tok.text, cx, cy, fs, tok.font, color, noteId);
        cx += width(tok.text, tok.font, fs);
      }
    });
  }
  const numbers = new Map(
    (d.allNotes || d.notes)
      .filter((n: any) => ["foot", "end"].includes(noteMode(n)))
      .map((n: any, i: number) => [n.id, i + 1]),
  );
  let notes = [...d.notes],
    slots = d.slots
      .slice(isInlineRole(d.slots?.[0]?.role) ? 0 : 1)
      .filter((a: any) => !mountedSlots.has(a.id));
  const ends: any[] = [];
  let collecting = true;
  function note(n: any, orphan = false, tried: string[] = []) {
    const spec = t.notes?.[n.id] || {},
      mode = tried.at(-1) || noteMode(n);
    if (orphan)
      p.issues.push(
        "Review anchor · " + n.id + " · " + (n.unresolved || "missing passage"),
      );
    if (mode === "hidden") {
      p.issues.push("Unplaced note · " + n.id);
      return;
    }
    if (mode === "end" && collecting) {
      ends.push(n);
      return;
    }
    const anchor = p.ops.findLast(
      (o: any) => o.part === (spec.anchorPart || n.part || n.part_id),
    );
    const inMargin = mode === "margin",
      over = mode === "overlay" && lastImage;
    const nw =
      spec.width ||
      (mode === "foot"
        ? area - margin
        : inMargin
          ? margin - 9
          : over
            ? lastImage.w * 0.81
            : avail);
    const face = spec.font ?? 2,
      fs = spec.size || (inMargin ? 8 : 9.3),
      lh = fs * 1.35,
      rawNoteText =
        (["foot", "end"].includes(mode) ? numbers.get(n.id) + ". " : "") +
        String(n.text || ""),
      richLines = wrapRichNote(rawNoteText, nw - 16, face, fs);
    if (
      spec.split &&
      ["inline", "end", "foot"].includes(mode) &&
      richLines.length * lh + 19 > h - 2 * m - 30
    ) {
      const limit = Math.max(1, Math.floor((h - 2 * m - 60) / lh));
      for (let i = 0; i < richLines.length; i += limit) {
        if (i || y > m + 12) page();
        const lines = richLines.slice(i, i + limit),
          height = lh * lines.length + 19;
        const ny = mode === "foot" ? h - m - height : y,
          from = p.ops.length;
        box(m, ny, nw, height, spec.paper || "#ede7d9");
        drawNoteLines(lines, m + 8, ny + 13, lh, fs, face, spec.color || t.ink, n.id);
        for (const op of p.ops.slice(from)) {
          op.note = n.id;
          op.footnote = mode === "foot";
          op.continued = i > 0;
        }
        if (mode === "foot") foot = height + 8;
        else y += height + 8;
      }
      return;
    }
    const height = richLines.length * lh + 19;
    let nx = left,
      ny = y;
    const gap = spec.gap ?? 6;
    const unsuitable =
      mode === "margin"
        ? Math.max(marginY, y - lead) + height > h - m ||
          marginY - y > (spec.distance ?? h)
        : mode === "overlay"
          ? !lastImage || height + 18 > lastImage.h
          : mode === "free"
            ? p.ops.some(
                (o) =>
                  o.note &&
                  o.type === "box" &&
                  o.x < (spec.x ?? m) + nw &&
                  o.x + o.w > (spec.x ?? m) &&
                  o.y < (spec.y ?? y) + height &&
                  o.y + o.h > (spec.y ?? y),
              )
            : false;
    if (unsuitable) {
      const plan = [noteMode(n), ...tried];
      const other = (spec.fallbacks || []).find(
        (option: string) =>
          ["inline", "margin", "overlay", "facing"].includes(option) &&
          !plan.includes(option),
      );
      if (other && !spec.pinned) {
        p.issues.push("Note " + n.id + " · " + mode + " → " + other);
        return note(n, false, [...tried, other]);
      }
      if (spec.pinned)
        p.issues.push(
          "Pinned note conflict · " +
            n.id +
            " · needs " +
            height.toFixed(1) +
            " pt",
        );
    }
    if (mode === "facing") {
      if (isVerso()) {
        // Queue for the facing recto without forcing an unnatural page break mid-prose.
        pendingFacing.push({ n, spec, nw, height, face, fs, lh, richLines });
        return;
      } else {
        const facing = pages.at(-2);
        if (facing) {
          const bottom =
            Math.max(
              m,
              ...facing.ops
                .filter((o) => !o.furniture && !o.footnote)
                .map((o) => o.y + (o.h || o.size || 0)),
            ) + 8;
          const reserved = Math.max(
            0,
            ...facing.ops.filter((o) => o.footnote).map((o) => h - m - o.y),
          );
          if (bottom + height < h - m - reserved) {
            const saved = p;
            p = facing;
            const begin = p.ops.length;
            box(m, bottom, nw, height, spec.paper || "#ede7d9");
            drawNoteLines(
              richLines,
              m + 8,
              bottom + 13,
              lh,
              fs,
              face,
              spec.color || t.ink,
              n.id,
            );
            for (const o of p.ops.slice(begin)) o.note = n.id;
            p = saved;
            return;
          }
        }
        p.issues.push("Facing note requires verso anchor · " + n.id);
        ensure(height + 8);
        ny = y;
        y += height + 8;
      }
    } else if (mode === "free") {
      nx = spec.x ?? m;
      ny = spec.y ?? y;
      if (spec.exclude)
        exclusions.push({
          x: nx,
          y: ny,
          w: nw,
          h: height,
          clearance: spec.clearance ?? 7,
        });
    } else if (inMargin) {
      nx = isVerso() ? m : w - m - nw;
      ny = Math.max(marginY, Math.min(y - lead, h - m - height));
      if (ny + height > h - m) {
        page();
        nx = isVerso() ? m : w - m - nw;
        ny = y;
      }
      marginY = ny + height + gap;
    } else if (over && height < lastImage.h) {
      nx = lastImage.x + 9;
      ny = lastImage.y + lastImage.h - height - 9;
      lastImage = null;
    } else if (mode === "foot") {
      if (
        Math.max(
          y,
          ...p.ops
            .filter((o) => !o.furniture && !o.footnote)
            .map((o) => o.y + (o.h || 0)),
        ) +
          height +
          12 >
        h - m - foot
      ) {
        p.issues.push("Footnote carried · " + n.id);
        page();
      }
      nx = m;
      for (const op of p.ops) if (op.footnote) op.y -= height + 8;
      foot += height + 8;
      ny = h - m - height - 8;
    } else {
      if (mode === "overlay")
        p.issues.push("Overlay fell back to inset · " + n.id);
      y = Math.max(y, floatEnd);
      ensure(height + 8);
      nx = left;
      ny = y;
      y += height + 11;
    }
    const from = p.ops.length;
    if (
      mode === "free" &&
      p.ops.some(
        (o) =>
          o.type === "text" &&
          o.x < nx + nw &&
          o.x + o.w > nx &&
          o.y > ny &&
          o.y - o.size < ny + height,
      )
    )
      p.issues.push("Note obscures text · " + n.id);
    box(nx, ny, nw, height, spec.paper || "#ede7d9");
    p.ops.at(-1).opacity = spec.opacity ?? 1;
    if (spec.leader && anchor && p.ops.includes(anchor)) {
      const x = anchor.x + anchor.w,
        dy = ny + height / 2 - anchor.y,
        dx = nx - x;
      box(x, anchor.y, Math.hypot(dx, dy), 0.55, t.accent);
      Object.assign(p.ops.at(-1), {
        destinationPart: anchor.part,
        transforms: [
          {
            x,
            y: anchor.y,
            angle: (Math.atan2(dy, dx) * 180) / Math.PI,
            scale: 1,
          },
        ],
      });
    }
    box(nx, ny, 1.6, height, t.accent);
    drawNoteLines(richLines, nx + 8, ny + 13, lh, fs, face, spec.color || t.ink, n.id);
    for (const op of p.ops.slice(from)) {
      op.note = n.id;
      if (mode === "foot") op.footnote = true;
    }
  }
  const mounted = new Set<string>();
  const mountedNotes = new Map<string, any[]>();
  const validPartIds = new Set<string>(d.parts.map((pt: any) => pt.id));
  function mount(children: any[]) {
    for (const child of children) {
      if (child.sourcePart && validPartIds.has(child.sourcePart)) {
        if (mounted.has(child.sourcePart)) {
          p!.issues.push("Duplicate mounted passage · " + child.sourcePart);
        } else {
          mounted.add(child.sourcePart);
        }
      }
      mount(child.children || []);
    }
  }
  mount(t.layers || []);
  for (const part of d.parts) {
    if (mounted.has(part.id)) {
      const boundNotes = notes.filter((o: any) =>
        t.notes?.[o.id]?.anchorPart
          ? t.notes[o.id].anchorPart === part.id
          : matches(part, o),
      );
      if (boundNotes.length) {
        mountedNotes.set(part.id, boundNotes);
        notes = notes.filter((o: any) => !boundNotes.includes(o));
      }
      continue;
    }
    const local = t.parts?.[part.id] || {},
      a = { ...t.paragraphStyles?.[local.style || part.style], ...local },
      original = part.body;
    const heading =
      part.kind === "heading" || /^#|^\*\*[^\n]+\*\*$/.test(original);
    const verse = (t.form ?? d.form) === "verse" && original.includes("\n");
    const size = +(a.size || (heading ? body * 1.12 : body)),
      f = +(a.font ?? (heading ? 1 : verse ? 2 : t.font)),
      lh = size * (a.leading || t.leading),
      tracking = +a.tracking || 0;
    const recipe: Recipe | undefined =
      a.features || t.features || a.axes || t.axes || a.language || t.language
        ? {
            features: { ...t.features, ...a.features },
            language: a.language || t.language,
            axes: a.axes || (f === t.font ? t.axes : undefined),
          }
        : undefined;
    const measureWord = (value: string) =>
      recipe
        ? measureRun(value, f, size, tracking, recipe)
        : width(value, f, size, tracking);
    if (size < (t.minimumSize || 0))
      p!.issues.push("Below minimum size · " + part.id);
    if (original.trim() === "---") {
      ensure(20);
      box(left + avail * 0.42, y, avail * 0.16, 0.8, t.accent);
      y += 17;
      continue;
    }
    y += a.before || 0;
    if (a.breakBefore && y > m + 10) page();
    if (a.keep)
      ensure(lh * measure(clean(original), avail, f, size, tracking).length);
    if (heading) ensure(lh * ((t.form ?? d.form) === "verse" ? 9 : 3));
    if (verse)
      ensure(
        original
          .split("\n")
          .reduce(
            (n: number, l: string) =>
              n +
              Math.max(
                1,
                measure(
                  clean(l),
                  avail - (a.hanging ?? size),
                  f,
                  size,
                  tracking,
                ).length,
              ),
            0,
          ) * lh,
      );
    const attached = notes.filter(
      (n: any) => noteMode(n) === "foot" && matches(part, n),
    );
    if (attached.length) {
      const reserve = attached.reduce((n: number, v: any) => {
        const spec = t.notes?.[v.id] || {},
          fs = spec.size || 9.3;
        return (
          n +
          27 +
          fs *
            1.35 *
            measure(
              numbers.get(v.id) + ". " + clean(v.text),
              (spec.width || area - margin) - 16,
              2,
              fs,
            ).length
        );
      }, 0);
      const need =
        reserve +
        lh * measure(clean(original), avail, f, size, tracking).length +
        body * t.gap +
        12;
      if (need < h - 2 * m - 10 && y + need > h - m - foot) page();
    }
    const board = (t.form ?? d.form) === "notice" && heading;
    if (board) {
      box(left, y, avail, lh + 6, t.accent);
      y += 3;
    }
    let idx = 0;
    const hasExplicitLetters = !!a.letters && Object.keys(a.letters).length > 0;
    if (hasExplicitLetters) {
      const emphasis = [...original.matchAll(/(\*{1,3})([^*\n]+)\1/g)];
      if (emphasis.length) {
        a.letters = { ...a.letters };
        let cursor = 0;
        for (const match of emphasis) {
          cursor = displayText(original).indexOf(
            match[2],
            Math.max(cursor, displayText(original.slice(0, match.index)).length),
          );
          if (cursor < 0) continue;
          const begin = graphemes(displayText(original).slice(0, cursor)).length;
          const empFont = resolveStyledFont(f, match[1].length);
          for (let i = begin; i < begin + graphemes(match[2]).length; i++)
            a.letters[i] = {
              font: empFont,
              ...a.letters[i],
            };
          cursor += match[2].length;
        }
      }
    }
    let drop = !!a.dropLines && !hasExplicitLetters && !heading;
    let streak = 0;
    for (const raw of original.split("\n")) {
      let content = clean(raw);
      let styledTokens = hasExplicitLetters ? null : parseInlineWords(raw, f);
      if (drop && content) {
        const cap = graphemes(content)[0],
          height = lh * a.dropLines,
          pt = height * 1.2;
        ensure(height);
        const w = width(cap, f, pt);
        text(cap, left, y + height * 0.87, pt, f, a.color || t.ink, part.id);
        exclusions.push({ x: left, y, w: w + 4, h: height - 1, clearance: 0 });
        content = content.slice(cap.length).trimStart();
        if (styledTokens?.length) {
          const rest = styledTokens[0].text.slice(cap.length);
          if (rest) styledTokens[0] = { ...styledTokens[0], text: rest };
          else styledTokens = styledTokens.slice(1);
        }
        drop = false;
      }
      if (raw.includes("\t") && !hasExplicitLetters) {
        ensure(lh);
        const cells = raw.split("\t"),
          tab = (i: number) =>
            i === 0 ? 0 : (a.tabs?.[i - 1] ?? (i * avail) / cells.length);
        const sets = cells.map((v: string, i: number) =>
          measure(
            clean(v),
            Math.max(12, tab(i + 1) - tab(i) - 5),
            f,
            size,
            tracking,
          ),
        );
        for (
          let row = 0;
          row < Math.max(...sets.map((v: string[]) => v.length));
          row++
        ) {
          ensure(lh);
          sets.forEach((set: string[], i: number) => {
            if (set[row])
              text(
                set[row],
                left + tab(i),
                y + size,
                size,
                f,
                a.color || t.ink,
                part.id,
                tracking,
                recipe,
              );
          });
          y += lh;
        }
        continue;
      }
      const words = styledTokens
        ? styledTokens.map((tok) => tok.text)
        : content.split(/\s+/).filter(Boolean);
      const wordFonts = styledTokens
        ? styledTokens.map((tok) => tok.font)
        : words.map(() => f);
      const wordJoins = styledTokens
        ? styledTokens.map((tok) => !!tok.joinPrev)
        : words.map(() => false);
      if (!words.length) {
        idx++;
        if (verse) y += lh;
      }
      const recipeFor = (wf: number): Recipe | undefined =>
        recipe ? (wf === f ? recipe : { ...recipe, axes: undefined }) : undefined;
      const measureStyled = (value: string, wordIndex: number) => {
        const wf = wordIndex >= 0 ? (wordFonts[wordIndex] ?? f) : f;
        const r = recipeFor(wf);
        return r
          ? measureRun(value, wf, size, tracking, r)
          : width(value, wf, size, tracking);
      };
      let start = 0;
      let plan =
        !hasExplicitLetters &&
        !verse &&
        !heading &&
        !exclusions.length &&
        y >= floatEnd &&
        words.length > 3
          ? paragraphBreaks(
              words,
              avail,
              a.indent ?? t.indent,
              f,
              size,
              tracking,
              measureStyled,
              wordJoins,
            )
          : null;
      const length = (word: string, offset: number, wordIndex = -1) =>
        hasExplicitLetters
          ? graphemes(word).reduce((sum, c, i) => {
              const l = a.letters[offset + i] || {};
              const gf = l.font ?? f;
              const gs = l.size || size;
              const gr = recipeFor(gf);
              const baseW = gr
                ? measureRun(c, gf, gs, tracking, gr)
                : width(c, gf, gs, tracking);
              return sum + baseW * (l.scale || 1) + (l.kern || 0);
            }, 0)
          : measureStyled(word, wordIndex);
      while (start < words.length) {
        if (t.grid) y = m + 10 + Math.ceil((y - m - 10) / t.grid) * t.grid;
        ensure(lh);
        const inset =
          !start && !heading && !verse
            ? (a.indent ?? t.indent)
            : start
              ? (a.hanging ?? (verse ? size : 0))
              : 0;
        const floatActive = y < floatEnd && side > 0;
        const bands = [...exclusions];
        if (floatActive) {
          if (floatFrame && y < floatFrame.y + floatFrame.h)
            bands.push(floatFrame);
          else
            bands.push({
              x: floatLeft ? left : left + avail - side,
              y,
              w: side,
              h: lh,
              clearance: 0,
            });
        }
        const slotsForLine = t.multiWrap && bands.length
          ? lineRegions(left, left + avail, y, lh, bands, Math.min(55, avail * 0.3))
          : [lineRegion(left, left + avail, y, lh, bands)];
        if (bands.length && (!slotsForLine.length || slotsForLine.every((r) => r.w - (board ? 16 : 0) - inset < Math.min(55, avail * 0.3)))) {
          y += lh;
          if (y > h - m - foot) advanceRegion();
          continue;
        }
        let advanced = false;
        const startBeforeLine = start;
        for (const region of slotsForLine) {
          if (start >= words.length) break;
          const segInset = region === slotsForLine[0] ? inset : 0;
          const max = region.w - (board ? 16 : 0) - segInset;
          if (max < 24 && (slotsForLine.length > 1 || bands.length > 0)) continue;
          const effectiveMax = Math.max(24, max);
          let end = start,
            len = 0,
            pos = idx;
          const usePlan = slotsForLine.length === 1 && plan && plan[start] > start;
          const plannedStop = usePlan ? plan[start] : words.length;
          while (end < plannedStop) {
            const sp = end === start || wordJoins[end] ? 0 : length(" ", pos++, -1);
            const n = length(words[end], pos, end);
            if (end > start && !wordJoins[end] && len + sp + n > effectiveMax) break;
            len += sp + n;
            pos += hasExplicitLetters
              ? graphemes(words[end++]).length
              : words[end++].length;
          }
          if (end <= start) end = start + 1;
          if (
            region === slotsForLine[0] &&
            t.minLines >= 2 &&
            end < words.length &&
            y + 2 * lh > h - m - foot &&
            y > m + 10 &&
            (!start ||
              (start > 1 &&
                width(words.slice(end, end + 30).join(" "), f, size, tracking) <=
                  max &&
                words.length - end <= 30))
          ) {
            advanceRegion();
            advanced = true;
            break;
          }
          if (
            a.hyphenate &&
            !hasExplicitLetters &&
            !verse &&
            streak < 2 &&
            (!a.language || a.language.startsWith("en")) &&
            (len > max || (end < words.length && max - len > max * 0.22))
          ) {
            let split = len > max ? (end > start ? end - 1 : start) : end;
            if (len > max) {
              while (split > start && (!words[split] || words[split].length <= 5))
                split--;
            }
            const word = words[split];
            if (word && word.length > 5) {
              const wf = wordFonts[split] ?? f;
              const segments = hyphenator.hyphenate(word);
              let prefixWidth = 0;
              if (split > start) {
                if (len <= max) {
                  prefixWidth = len + (wordJoins[split] ? 0 : measureWord(" "));
                } else {
                  for (let wi = start; wi < split; wi++) {
                    prefixWidth +=
                      (wi > start && !wordJoins[wi] ? measureWord(" ") : 0) +
                      measureStyled(words[wi], wi);
                  }
                  if (!wordJoins[split]) prefixWidth += measureWord(" ");
                }
              }
              for (let n = segments.length - 1; n > 0; n--) {
                const prefix = segments.slice(0, n).join("") + "-";
                const pw = recipeFor(wf)
                  ? measureRun(prefix, wf, size, tracking, recipeFor(wf)!)
                  : width(prefix, wf, size, tracking);
                if (prefixWidth + pw <= max) {
                  words.splice(split, 1, prefix, segments.slice(n).join(""));
                  wordFonts.splice(split, 1, wf, wf);
                  wordJoins.splice(split, 1, wordJoins[split], false);
                  len = prefixWidth + pw;
                  end = split + 1;
                  if (plan) {
                    const rest = split + 1;
                    if (words.length - rest > 3) {
                      const sub = paragraphBreaks(
                        words.slice(rest),
                        avail,
                        0,
                        f,
                        size,
                        tracking,
                        (v, wi) => measureStyled(v, wi < 0 ? -1 : wi + rest),
                        wordJoins.slice(rest),
                      );
                      plan = new Int32Array(words.length);
                      for (let k = 0; k < sub.length; k++)
                        plan[rest + k] = rest + sub[k];
                    } else {
                      plan = null;
                    }
                  }
                  break;
                }
              }
            }
          }
          let line = "";
          for (let wi = start; wi < end; wi++) {
            line += (wi > start && !wordJoins[wi] ? " " : "") + words[wi];
          }
          streak = line.endsWith("-") ? streak + 1 : 0;
          const align =
            (end === words.length ? a.lastAlign : undefined) ??
            a.align ??
            (verse ? "center" : heading ? "left" : t.align);
          let spaceCount = 0;
          for (let wi = start + 1; wi < end; wi++) {
            if (!wordJoins[wi]) spaceCount++;
          }
          const extra =
            align === "justify" && end < words.length && spaceCount > 0
              ? (max - len) / spaceCount
              : 0;
          let x =
            region.x +
            segInset +
            (board ? 8 : 0) +
            (align === "center"
              ? (max - len) / 2
              : align === "right"
                ? max - len
                : 0);
          const ink = board ? t.paper : a.color || t.ink;
          const from = p!.ops.length;
          if (hasExplicitLetters) {
            for (const c of graphemes(line)) {
              const l = a.letters[idx++] || {};
              const gf = l.font ?? f;
              const gs = l.size || size;
              text(
                c,
                x,
                y + size - (l.raise || 0),
                gs,
                gf,
                l.color || ink,
                part.id,
                tracking,
                recipeFor(gf),
              );
              if (l.outline && c.trim()) p!.ops.at(-1).outline = l.outline;
              if ((l.angle || l.scale) && c.trim())
                p!.ops.at(-1).transforms = [
                  {
                    x,
                    y: y + size - (l.raise || 0),
                    angle: l.angle || 0,
                    scale: l.scale || 1,
                  },
                ];
              x += length(c, idx - 1) + (c === " " ? extra : 0);
            }
            idx++;
          } else {
            const mixedFonts = new Set(wordFonts.slice(start, end)).size > 1;
            if (extra > 0 || mixedFonts) {
              const spaceW = measureWord(" ") + extra;
              for (let wi = start; wi < end; wi++) {
                if (wi > start && !wordJoins[wi]) x += spaceW;
                const wf = wordFonts[wi] ?? f;
                const wText = words[wi];
                text(wText, x, y + size, size, wf, ink, part.id, tracking, recipeFor(wf));
                x += measureStyled(wText, wi);
              }
            } else {
              const wf = wordFonts[start] ?? f;
              text(line, x, y + size, size, wf, ink, part.id, tracking, recipeFor(wf));
            }
          }
          for (const o of p!.ops.slice(from)) {
            o.column = column;
            o.readingOrder = p!.ops.indexOf(o);
          }
          if (len > effectiveMax + 1) p!.issues.push("Long line · " + part.id);
          start = end;
        }
        if (advanced) continue;
        // Safety guard: never spin endlessly if an exclusion blocked every slot on a line.
        if (start === startBeforeLine) {
          y += lh;
          if (y > h - m - foot) advanceRegion();
          continue;
        }
        y += lh;
      }
    }
    for (const locator of a.references || part.references || []) {
      y = Math.max(y, floatEnd);
      ensure(15);
      p!.ops.push({
        type: "text",
        locator,
        font: 2,
        x: left,
        y: y + 10,
        size: 9.5,
        color: t.accent,
        w: avail,
        text: "",
        part: part.id,
        tracking: 0,
      });
      y += 15;
    }
    y += a.after ?? (heading ? 10 : body * t.gap);
    for (const n of notes.filter((n) =>
      t.notes?.[n.id]?.anchorPart
        ? t.notes[n.id].anchorPart === part.id
        : matches(part, n),
    )) {
      if (numbers.has(n.id)) {
        const prev = [...p!.ops].reverse().find((o) => o.part === part.id);
        if (prev)
          text(
            String(numbers.get(n.id)),
            prev.x + prev.w + 1,
            prev.y - size * 0.38,
            size * 0.6,
            1,
            t.accent,
            n.id,
          );
      }
      note(n);
      notes = notes.filter((o) => o !== n);
    }
    for (const slot of slots.filter((r: any) => matches(part, r))) {
      slots = slots.filter((r: any) => r !== slot);
      if (t.omit?.[slot.id]) {
        if (slot.required !== false)
          p!.issues.push("Missing required image · " + slot.id);
        continue;
      }
      if (slot.role === "plate" || t.placements?.[slot.id]?.wrap === "plate") {
        page(false);
        picture(
          t.images?.[slot.id] || slot.asset,
          -t.bleed,
          -t.bleed,
          w + 2 * t.bleed,
          h + 2 * t.bleed,
          slot.id,
        );
        if (part !== d.parts.at(-1) || notes.length || slots.length) page();
        continue;
      }
      y = Math.max(y, floatEnd);
      const frame = t.placements?.[slot.id] || {},
        sideChoice =
          frame.wrap === "inner"
            ? (d.firstFolio + p!.index) % 2
              ? "left"
              : "right"
            : frame.wrap === "outer"
              ? (d.firstFolio + p!.index) % 2
                ? "right"
                : "left"
              : frame.wrap,
        floated = ["right", "left"].includes(sideChoice);
      const iw = floated ? avail * (frame.width || 0.46) : avail;
      const selected = t.images?.[slot.id] || slot.asset;
      const override = t.metadata?.[selected];
      if (selected !== slot.asset && slot.caption && !override?.caption)
        p!.issues.push("Check caption and attribution · " + slot.id);
      const lines = measure(override?.caption ?? slot.caption ?? "", iw, 2, 9),
        ih = frame.height || Math.min(h * 0.34, iw * 0.54);
      ensure(ih + lines.length * 12 + 23);
      const top = y,
        ix = sideChoice === "right" ? left + avail - iw : left;
      lastImage = picture(
        t.images?.[slot.id] || slot.asset,
        ix,
        y,
        iw,
        ih,
        slot.id,
      );
      y += ih + 4;
      for (const l of lines) {
        text(l, ix, y + 9, 9, 2, t.ink, slot.id);
        y += 12;
      }
      y += 12;
      if (floated) {
        floatFrame = lastImage;
        floatLeft = sideChoice === "left";
        side = iw + 10;
        floatEnd = y;
        y = top;
      }
    }
  }
  for (const n of notes) note(n, true);
  while (pendingFacing.length) {
    const force = !isVerso();
    page(true, force);
  }
  collecting = false;
  if (ends.length) {
    ensure(44);
    text(t.endTitle || "Notes", left, y + 14, 14, 1, t.ink, "");
    y += 24;
    for (const n of ends) note(n);
  }
  for (const slot of slots) {
    if (t.omit?.[slot.id] && slot.required === false) continue;
    p!.issues.push(
      "Unmatched image · " +
        slot.id +
        " · " +
        (slot.unresolved || "missing passage"),
    );
  }
  function layer(
    a: any,
    left = 0,
    top = 0,
    chain: any[] = [],
    available = area,
  ) {
    a = {
      ...a,
      w: a.flex ? Math.max(1, available - (a.x || 0) - (a.right || 0)) : a.w,
    };
    const from = p.ops.length;
    const x = left + (a.x || 0),
      y = top + (a.y || 0);
    const transforms = [
      ...chain,
      {
        x,
        y,
        w: a.w,
        h: a.h,
        angle: a.angle || 0,
        scale: a.scale || 1,
        clip: a.clip,
      },
    ];
    const containerId = a.id;
    let mountedPartId = "";
    if (a.sourcePart) {
      const src = d.parts.find((v: any) => v.id === a.sourcePart);
      if (!src) {
        p.issues.push("Missing layer source · " + a.sourcePart);
        return;
      }
      mountedPartId = src.id;
      a = { ...a, text: clean(src.body) };
    }
    if (a.missing) {
      p.issues.push("Missing template region · " + containerId);
      return;
    }
    if (a.asset) picture(a.asset, x, y, a.w, a.h, a.slot || containerId);
    else if (a.text) {
      const bgFill = a.fill || a.paper;
      if (bgFill && a.w && a.h) box(x, y, a.w, a.h, bgFill);
      const padX = bgFill ? 6 : 0;
      const padY = bgFill ? 4 : 0;
      const fs = a.size || 12,
        face = a.font || 0;
      const textW = a.w ? Math.max(24, a.w - padX * 2) : 0;
      const lines = textW ? measure(a.text, textW, face, fs) : [a.text];
      const inkColor = a.textColor || (bgFill ? t.ink : a.color || t.ink);
      lines.forEach((line, i) =>
        text(
          line,
          x + padX,
          y + padY + fs + i * fs * (a.leading || 1.25),
          fs,
          face,
          inkColor,
          mountedPartId || containerId,
        ),
      );
      if (a.h && padY * 2 + lines.length * fs * (a.leading || 1.25) > a.h)
        p.issues.push("Overset layer · " + (containerId || mountedPartId));
    } else if (a.fill || a.color || !a.children)
      box(x, y, a.w, a.h, a.fill || a.color || t.accent);
    for (const op of p.ops.slice(from))
      Object.assign(op, {
        transforms,
        layer: containerId,
        opacity: a.opacity,
        gradient: a.gradient,
      });
    if (mountedPartId && mountedNotes.has(mountedPartId)) {
      let noteY = y + (a.h || (a.size || 12) * 1.5) + 6;
      const nw = a.w || Math.min(avail, 180);
      for (const mn of mountedNotes.get(mountedPartId)!) {
        const spec = t.notes?.[mn.id] || {};
        const face = spec.font ?? 2;
        const fs = spec.size || 8.5;
        const lh = fs * 1.35;
        const richLines = wrapRichNote(String(mn.text || ""), nw - 16, face, fs);
        const nh = richLines.length * lh + 16;
        const nf = p.ops.length;
        box(x, noteY, nw, nh, spec.paper || "#ede7d9");
        p.ops.at(-1).opacity = spec.opacity ?? 1;
        box(x, noteY, 1.6, nh, t.accent);
        drawNoteLines(richLines, x + 8, noteY + 12, lh, fs, face, spec.color || t.ink, mn.id);
        for (const op of p.ops.slice(nf)) {
          Object.assign(op, { transforms: chain, note: mn.id, layer: containerId });
        }
        noteY += nh + 6;
      }
      mountedNotes.delete(mountedPartId);
    }
    if (a.border && a.h && a.w) {
      const n = a.border,
        c = a.stroke || t.accent;
      const from = p.ops.length;
      box(x, y, a.w, n, c);
      box(x, y + a.h - n, a.w, n, c);
      box(x, y, n, a.h, c);
      box(x + a.w - n, y, n, a.h, c);
      for (const op of p.ops.slice(from))
        Object.assign(op, { transforms, layer: containerId });
    }
    for (const child of [...(a.children || [])].sort(
      (a, b) => (a.order || 0) - (b.order || 0),
    )) {
      if (
        (a.w && child.w && !child.flex && child.x + child.w > a.w) ||
        (a.h && child.h && child.y + child.h > a.h)
      )
        p.issues.push("Container overflow · " + child.id);
      layer(child, x, y, transforms, a.w);
    }
  }
  for (const a of t.layers || []) {
    const requestedIdx = (a.page || 0) - (d.offset || 0);
    let target = a.anchor
      ? pages.find((pg) => pg.ops.some((o) => o.part === a.anchor))
      : pages[requestedIdx];
    if (!target) {
      if (!d.continuation && !d.allNotes)
        pages[0].issues.push("Missing layer target · " + a.id);
      if (a.sourcePart && pages.length) {
        // Never allow a mounted passage to disappear silently when its layer's page shifts.
        target = pages[Math.max(0, Math.min(pages.length - 1, requestedIdx))];
      } else {
        continue;
      }
    }
    p = target;
    layer(a);
  }

  const cursors = new Map<string, number>();
  const sourceParts = new Map<string, any>(d.parts.map((a: any) => [a.id, a]));
  for (const pg of pages) {
    for (const op of pg.ops) {
      if (op.type === "image" && op.credit && t.printCredits && !op.furniture) {
        const mark = {
          type: "text",
          text: op.credit,
          size: 7,
          tracking: 0,
          font: 0,
          x: op.x + 4,
          y: op.y + op.h - 4,
          w: width(op.credit, 0, 7),
          color: t.ink,
          part: "credit",
        };
        pg.ops.push(mark);
      }
    }
    const panels = pg.ops.filter((o) => o.note && o.type === "box" && o.w > 2);
    for (const [i, u] of panels.entries())
      for (const v of panels.slice(i + 1)) {
        if (
          u.x < v.x + v.w &&
          v.x < u.x + u.w &&
          u.y < v.y + v.h &&
          v.y < u.y + u.h
        )
          pg.issues.push(
            "Note collision · " +
              u.note +
              " / " +
              v.note +
              " · move by " +
              Math.ceil(u.y + u.h - v.y + 6) +
              " pt or use inline",
          );
      }
    for (const op of pg.ops) {
      if (!op.furniture) op.owner = d.id;
      if (op.part) {
        const original = !op.locator && sourceParts.get(op.part);
        if (original) {
          op.page_id = original.page_id || d.page_id;
          op.part_id = op.part;
          if (op.text) {
            const value = displayText(original.body);
            const cur = cursors.get(op.part) || 0;
            let needle = op.text;
            let at = value.indexOf(needle, cur);
            if (at < 0 && needle.endsWith("-")) {
              needle = needle.slice(0, -1);
              at = value.indexOf(needle, cur);
            }
            if (at >= 0) {
              op.start = at;
              op.end = at + needle.length;
              cursors.set(op.part, op.end);
            }
          }
        }
      }
      if (op.asset) op.asset_id = op.candidate || op.asset;
      if (op.asset || op.part) op.placement_id = d.placement_id || d.id;
    }
    for (const a of pg.ops) {
      if (a.transforms?.length && a.w && (a.h || a.size)) {
        const corners = [
          [a.x, a.y],
          [a.x + a.w, a.y],
          [a.x + a.w, a.y + (a.h || 0)],
          [a.x, a.y + (a.h || 0)],
        ].map(([cx, cy]) => transformPoint(cx, cy, a.transforms));
        if (
          corners.some(
            ([cx, cy]) =>
              cx < -t.bleed || cx > w + t.bleed + 1 || cy < -t.bleed || cy > h + t.bleed,
          )
        )
          pg.issues.push("Outside trim");
      } else if (
        a.x < -t.bleed ||
        a.x + a.w > w + t.bleed + 1 ||
        a.y < -t.bleed ||
        a.y + (a.h || 0) > h + t.bleed
      )
        pg.issues.push("Outside trim");
    }
    pg.occupied = pg.ops.reduce(
      (n, o) =>
        o.furniture || o.footnote
          ? n
          : Math.max(n, o.y + (o.h ?? o.size * 0.3)),
      0,
    );
    pg.reserved = pg.ops.reduce(
      (n, o) => (o.footnote ? Math.max(n, h - m - o.y + 4) : n),
      0,
    );
    pg.issues = [...new Set(pg.issues)];
  }
  return pages;
}
export function crop(a: any, img: any) {
  const g = a.grade || {},
    turn = g.rotate % 180 === 90,
    fw = turn ? a.h : a.w,
    fh = turn ? a.w : a.h;
  if (a.half != null) {
    const full = 2 * (a.w - a.overlap);
    if (full <= a.w) throw Error("Excess crossover");
    const [x, y, w, h] = crop({ ...a, half: null, w: full }, img);
    const fraction = a.w / full;
    if (turn)
      return [
        x,
        y + (g.rotate === 90 ? 1 - a.half : a.half) * h * (1 - fraction),
        w,
        h * fraction,
      ];
    return [
      x +
        (g.flip || g.rotate === 180 ? 1 - a.half : a.half) * w * (1 - fraction),
      y,
      w * fraction,
      h,
    ];
  }
  const scale = Math.max(fw / img.width, fh / img.height) * (g.zoom || 1);
  const w = fw / scale,
    h = fh / scale;
  return [
    (img.width - w) * (g.x ?? 0.5),
    (img.height - h) * (g.y ?? 0.5),
    w,
    h,
  ];
}
export function draw(ctx: any, a: any, img?: any) {
  ctx.save();
  try {
    surface(ctx, a);
    drawContent(ctx, a, img);
  } finally {
    ctx.restore();
  }
}
function drawContent(ctx: any, a: any, img?: any) {
  ctx.fillStyle = a.color || "#ddd6c4";
  if (a.type === "text") {
    const face = fonts[a.font] || fonts[0];
    if (!face) return;
    if (a.run) {
      try {
        ctx.beginPath();
        outline(a, (cmd, values) => ctx[cmd](...values));
        ctx.fill();
        if (a.outline) {
          ctx.lineWidth = a.outline;
          ctx.strokeStyle = a.color;
          ctx.stroke();
        }
        return;
      } catch {
        // Fall through to standard glyph path rendering so text never disappears.
      }
    }
    face
      .getPath(a.text, a.x, a.y, a.size, {
        kerning: true,
        features: { liga: false, rlig: false },
        letterSpacing: a.tracking / (a.size || 1),
      })
      .commands.forEach((c: any, i: number) => {
        if (!i) ctx.beginPath();
        if (c.type === "M") ctx.moveTo(c.x, c.y);
        if (c.type === "L") ctx.lineTo(c.x, c.y);
        if (c.type === "Q") ctx.quadraticCurveTo(c.x1, c.y1, c.x, c.y);
        if (c.type === "C") ctx.bezierCurveTo(c.x1, c.y1, c.x2, c.y2, c.x, c.y);
        if (c.type === "Z") ctx.closePath();
      });
    if (a.text.trim()) {
      ctx.fill();
      if (a.outline) {
        ctx.lineWidth = a.outline;
        ctx.strokeStyle = a.color;
        ctx.stroke();
      }
    }
  } else if (a.type === "image") {
    if (!img) {
      // Never cover text with a solid opaque rectangle when artwork is missing or loading.
      if (a.slot === "background") return;
      ctx.save();
      ctx.fillStyle = "rgba(153, 72, 47, 0.05)";
      ctx.fillRect(a.x, a.y, a.w, a.h);
      ctx.strokeStyle = "rgba(153, 72, 47, 0.35)";
      ctx.lineWidth = 0.75;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(a.x + 0.5, a.y + 0.5, Math.max(0, a.w - 1), Math.max(0, a.h - 1));
      ctx.restore();
      return;
    }
    const g = a.grade || {};
    ctx.save();
    if (a.contour?.length >= 3) {
      ctx.beginPath();
      a.contour.forEach(([x, y]: number[], i: number) =>
        i
          ? ctx.lineTo(a.x + x * a.w, a.y + y * a.h)
          : ctx.moveTo(a.x + x * a.w, a.y + y * a.h),
      );
      ctx.closePath();
      ctx.clip();
    }
    const pixelGrade = needsPixelGrade(g);
    if (!pixelGrade) {
      ctx.filter =
        "brightness(" +
        (g.brightness ?? 1) +
        ") contrast(" +
        (g.contrast ?? 1) +
        ") saturate(" +
        (g.saturate ?? 1) +
        ") hue-rotate(" +
        (g.hue || 0) +
        "deg)";
    }
    ctx.globalAlpha *= g.opacity ?? 1;
    ctx.translate(a.x + a.w / 2, a.y + a.h / 2);
    ctx.scale(g.flip ? -1 : 1, 1);
    ctx.rotate(((g.rotate || 0) * Math.PI) / 180);
    const turn = g.rotate % 180 === 90,
      fw = turn ? a.h : a.w,
      fh = turn ? a.w : a.h;
    if (pixelGrade) {
      const scale = Math.max(
        0.1,
        Math.hypot(ctx.getTransform().a, ctx.getTransform().b),
      );
      const W = Math.max(1, Math.round(fw * scale)),
        H = Math.max(1, Math.round(fh * scale));
      const buf =
        typeof OffscreenCanvas !== "undefined"
          ? new OffscreenCanvas(W, H)
          : new ctx.canvas.constructor(W, H);
      const c = buf.getContext("2d");
      c.drawImage(img, ...crop(a, img), 0, 0, W, H);
      correct(c, g, W, H);
      ctx.drawImage(buf, -fw / 2, -fh / 2, fw, fh);
    } else ctx.drawImage(img, ...crop(a, img), -fw / 2, -fh / 2, fw, fh);
    ctx.restore();
  } else if (a.gradient) {
    for (let i = 0; i < 128; i++) {
      ctx.fillStyle = shade(a.color, a.gradient, i / 127);
      ctx.fillRect(a.x, a.y + (a.h * i) / 128, a.w, a.h / 128 + 0.02);
    }
  } else ctx.fillRect(a.x, a.y, a.w, a.h);
}
export function shade(a: string, b: string, t: number) {
  return (
    "#" +
    [1, 3, 5]
      .map((i) =>
        Math.round(
          parseInt(a.slice(i, i + 2), 16) * (1 - t) +
            parseInt(b.slice(i, i + 2), 16) * t,
        )
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
export async function paint(
  c: any,
  p: Page,
  load: any,
  scale = 1,
  opts?: { bleed?: number; cropMarks?: boolean; signal?: AbortSignal },
) {
  // Preload unique artwork on this page in parallel BEFORE clearing/resizing the canvas
  // so aborts or missing images never leave the canvas blank or half-painted.
  const assets = Array.from(
    new Set<string>(p.ops.map((o) => o.asset).filter(Boolean)),
  );
  const loaded = new Map<string, any>();
  let aborted = false;
  if (assets.length) {
    await Promise.all(
      assets.map(async (k) => {
        try {
          const img = await load(k);
          if (opts?.signal?.aborted) {
            if (typeof img?.close === "function") img.close();
            aborted = true;
            return;
          }
          loaded.set(k, img);
        } catch (e: any) {
          if (e?.name === "AbortError") {
            aborted = true;
            return;
          }
          p.issues.push("Missing file " + k);
        }
      }),
    );
  }
  if (aborted || opts?.signal?.aborted) {
    for (const img of loaded.values()) {
      if (typeof img?.close === "function") img.close();
    }
    return;
  }

  const bleed = opts?.bleed || 0;
  const markPad = opts?.cropMarks ? 18 : 0;
  const pad = bleed + markPad;
  const targetW = Math.round((p.w + pad * 2) * scale);
  const targetH = Math.round((p.h + pad * 2) * scale);
  if (c.width !== targetW || c.height !== targetH) {
    c.width = targetW;
    c.height = targetH;
  }
  const ctx = c.getContext("2d");
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  if (pad > 0) {
    ctx.fillStyle = "#e5e3dc";
    ctx.fillRect(0, 0, p.w + pad * 2, p.h + pad * 2);
    ctx.save();
    ctx.translate(pad, pad);
  }
  try {
    for (const op of p.ops) {
      const img = op.asset ? loaded.get(op.asset) : undefined;
      if (p.focus && op.owner && op.owner !== p.focus) {
        ctx.save();
        ctx.globalAlpha = 0.19;
        draw(ctx, op, img);
        ctx.restore();
      } else draw(ctx, op, img);
    }
  } finally {
    for (const img of loaded.values()) {
      if (typeof img?.close === "function") img.close();
    }
  }
  if (pad > 0) {
    if (bleed > 0) {
      ctx.strokeStyle = "rgba(180, 60, 40, 0.45)";
      ctx.lineWidth = 0.5;
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(0, 0, p.w, p.h);
      ctx.setLineDash([]);
    }
    if (opts?.cropMarks) {
      ctx.strokeStyle = "#111";
      ctx.lineWidth = 0.35;
      for (const cx of [0, p.w]) {
        for (const cy of [0, p.h]) {
          const sx = cx ? 1 : -1;
          const sy = cy ? 1 : -1;
          ctx.beginPath();
          ctx.moveTo(cx + sx * (bleed + 2), cy);
          ctx.lineTo(cx + sx * (bleed + 15), cy);
          ctx.moveTo(cx, cy + sy * (bleed + 2));
          ctx.lineTo(cx, cy + sy * (bleed + 15));
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }
}

function matches(p: any, n: any) {
  if (n.unresolved) return false;
  return n.part_id || n.part
    ? (n.part_id ?? n.part) === p.id
    : !!n.anchor && clean(p.body).includes(clean(n.anchor));
}
const anchorCache = new WeakMap<object, { text: string; ends: number[] }>();
function anchorText(value: string) {
  return clean(value)
    .normalize("NFC")
    .replace(/[\s*>_~`#]+/g, " ")
    .trim();
}
export function bindDocument(d: any, s: any) {
  let body = anchorCache.get(d.parts);
  if (!body) {
    let text = "";
    const ends: number[] = [];
    for (const p of d.parts) {
      const str = anchorText(p.body);
      if (str) text += (text ? " " : "") + str;
      ends.push(text.length);
    }
    body = { text, ends };
    anchorCache.set(d.parts, body);
  }
  const { text, ends } = body;
  function bind(item: any, override?: string) {
    const part_id = override || item.part_id || item.part;
    if (part_id)
      return {
        ...item,
        part_id,
        unresolved: d.parts.some((p: any) => p.id === part_id)
          ? undefined
          : "missing passage",
      };
    const quote = anchorText(item.anchor || "");
    const at = quote ? text.indexOf(quote) : -1;
    if (at < 0 || text.indexOf(quote, at + 1) !== -1)
      return { ...item, unresolved: at < 0 ? "unmatched" : "ambiguous" };
    const last = ends.findIndex((end) => end >= at + quote.length);
    const first = ends.findIndex((end) => end > at);
    return {
      ...item,
      part_id: d.parts[last].id,
      start_part: d.parts[first].id,
    };
  }
  const design = s.design[d.id] || {};
  return {
    ...d,
    slots: d.slots.map((a: any, i: number) =>
      i || isInlineRole(a.role)
        ? bind(a, design.placements?.[a.id]?.anchorPart)
        : a,
    ),
    notes: d.notes.map((n: any) => bind(n, design.notes?.[n.id]?.anchorPart)),
  };
}
export function slicePartRange(bound: any, range: any) {
  if (!Array.isArray(range) || range.length !== 2) return bound;
  const [startId, endId] = range;
  const from = startId ? bound.parts.findIndex((p: any) => p.id === startId) : 0;
  const to = endId
    ? bound.parts.findIndex((p: any) => p.id === endId)
    : bound.parts.length - 1;
  if (from < 0 || to < from) return bound;
  const sliced = bound.parts.slice(from, to + 1);
  const ids = new Set(sliced.map((p: any) => p.id));
  return {
    ...bound,
    parts: sliced,
    notes: bound.notes.filter((n: any) => !n.part_id || ids.has(n.part_id)),
    slots: bound.slots.filter(
      (a: any, i: number) =>
        (!i && !isInlineRole(a.role)) ||
        !a.part_id ||
        ids.has(a.part_id),
    ),
    allNotes: bound.notes,
  };
}
// Splits only the edition view. Source passages and their IDs remain intact.
export function arrange(docs: any[], s: any) {
  docs = docs.map((d) =>
    slicePartRange(bindDocument(d, s), s.design?.[d.id]?.partRange),
  );
  const children = new Map<string, any[]>();
  for (const child of docs) {
    const at = s.design[child.id]?.insertAfter;
    if (!at || child.structure === "flow") continue;
    const parent = docs.find(
      (d) =>
        d.id === at.document &&
        d.structure === "flow" &&
        d.parts.some((p: any) => p.id === at.part),
    );
    if (parent)
      children.set(JSON.stringify([at.document, at.part]), [
        ...(children.get(JSON.stringify([at.document, at.part])) || []),
        child,
      ]);
  }
  const inserted = new Set([...children.values()].flat());
  const result: any[] = [];
  for (const d of docs) {
    if (inserted.has(d)) continue;
    if (
      d.structure !== "flow" ||
      !d.parts.some((p: any) => children.has(JSON.stringify([d.id, p.id])))
    ) {
      result.push(d);
      continue;
    }
    let first = true,
      parts: any[] = [],
      pending = d.notes,
      remaining = d.slots.slice(isInlineRole(d.slots?.[0]?.role) ? 0 : 1);
    for (const p of d.parts) {
      parts.push(p);
      if (!children.has(JSON.stringify([d.id, p.id])) && p !== d.parts.at(-1))
        continue;
      const belongs = (x: any) =>
        p === d.parts.at(-1) || parts.some((part) => matches(part, x));
      const linked = (n: any) => {
        const anchor = s.design[d.id]?.notes?.[n.id]?.anchorPart;
        return anchor
          ? p === d.parts.at(-1) || parts.some((part) => part.id === anchor)
          : belongs(n);
      };
      const notes = pending.filter(linked);
      pending = pending.filter((n: any) => !linked(n));
      const slots = remaining.filter(belongs);
      remaining = remaining.filter((x: any) => !slots.includes(x));
      result.push({
        ...d,
        parts,
        notes,
        allNotes: d.notes,
        slots: isInlineRole(d.slots?.[0]?.role) ? slots : [d.slots[0], ...slots],
        continuation: !first,
      });
      result.push(...(children.get(JSON.stringify([d.id, p.id])) || []));
      parts = [];
      first = false;
    }
  }
  return result;
}
