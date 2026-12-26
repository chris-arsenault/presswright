import { locate } from "./bindings";
import {
  compose,
  style,
  arrange,
  defaults,
  renderRunningToken,
  type Page,
  fonts,
} from "./engine";

// Physical order belongs to the edition. Cache unnumbered fragments, including
// split boundaries, so moving a work only rebinds its furniture and folios.
export function volumeComposer() {
  const cache = new Map<string, { key: string; pages: Page[] }>();
  let source: any;
  return function paginate(
    book: any,
    s: any,
    vol: number,
    resolveLocators = true,
  ) {
    if (source !== book) {
      cache.clear();
      source = book;
    }
    const docs = arrange(
      s.orders[vol].map((id: string) => ({
        ...book.docs[id],
        printVolume: vol,
        bookTitle: book.title || s.settings?.runningTitle || "",
        structure: s.design[id]?.structure ?? book.docs[id].structure,
        volumeTitle: s.volumes?.[vol] || book.volumes[vol],
      })),
      s,
    );
    const base = { ...defaults, ...s.settings, ...(s.settings?.volumeStyles?.[vol] || {}) };
    const pages: Page[] = [],
      toc: any[] = [],
      counts = new Map<string, number>(),
      index = new Map<string, Set<string>>();
    const romanNumerals = [
      "I",
      "II",
      "III",
      "IV",
      "V",
      "VI",
      "VII",
      "VIII",
      "IX",
      "X",
    ];
    const roman = (n: number) => romanNumerals[n] || String(n + 1);
    function parseDestination(pageRef: unknown) {
      if (typeof pageRef === "number") return pageRef > 0 ? pageRef : undefined;
      const first = String(pageRef ?? "").split(",")[0].trim();
      if (!first) return undefined;
      const dot = first.indexOf("·");
      if (dot >= 0) {
        const volPart = first.slice(0, dot).trim();
        const folio = Number(first.slice(dot + 1).trim());
        if (!Number.isFinite(folio) || folio <= 0) return undefined;
        const romanIdx = romanNumerals.indexOf(volPart);
        const volNum = Number(volPart);
        const volume =
          romanIdx >= 0
            ? romanIdx
            : Number.isInteger(volNum) && volNum > 0
              ? volNum - 1
              : -1;
        return volume >= 0 ? { volume, folio } : folio;
      }
      const n = Number(first);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    }
    const rows = Math.max(1, Math.floor((base.h - 2 * base.margin - 56) / 21));
    function generated(kind: string): Page {
      const folio = pages.length + 1;
      const page: Page = {
        id: "",
        generated: kind,
        index: pages.length,
        folio,
        w: base.w,
        h: base.h,
        ops: [
          {
            type: "box",
            proofOnly: !base.printPaper,
            color: base.paper,
            x: 0,
            y: 0,
            w: base.w,
            h: base.h,
            furniture: true,
          },
          ...(kind !== "Blank" && !kind.startsWith("Reserved")
            ? [
                {
                  type: "text",
                  text: kind.toUpperCase(),
                  x: base.margin,
                  y: 29,
                  size: 7.4,
                  font: 1,
                  color: base.accent,
                  w: fonts[1].getAdvanceWidth(kind.toUpperCase(), 7.4),
                  tracking: 1.1,
                  furniture: true,
                },
                {
                  type: "box",
                  color: base.accent,
                  x: base.margin,
                  y: 38,
                  w: base.w - 2 * base.margin - (base.gutter || 0),
                  h: 0.55,
                  furniture: true,
                },
                {
                  type: "text",
                  text: String(folio),
                  x: base.w / 2 - fonts[0].getAdvanceWidth(String(folio), 9) / 2,
                  y: base.h - 17,
                  size: 9,
                  font: 0,
                  color: base.accent,
                  part: "folio",
                  w: fonts[0].getAdvanceWidth(String(folio), 9),
                  tracking: 0,
                  furniture: true,
                },
              ]
            : []),
        ],
        issues: [],
      };
      pages.push(page);
      return page;
    }
    const entries = docs.filter(
      (d) => !d.continuation && !style(d, s).omitContents,
    );
    if (base.contents)
      for (let i = 0; i < entries.length; i += rows) generated("Contents");
    for (const d of docs) {
      const t = style(d, s);
      d.offset = counts.get(d.id) || 0;
      if (
        !d.continuation &&
        ((t.wrap === "crossover" && pages.length % 2 === 0) ||
          (t.wrap !== "crossover" &&
            t.start === "recto" &&
            pages.length % 2 === 1) ||
          (t.start === "verso" && pages.length % 2 === 0))
      )
        generated("Blank");
      if (
        !d.continuation &&
        t.geometryLock?.first > pages.length + 1 &&
        t.geometryLock.allowPadding
      ) {
        if (t.geometryLock.first - pages.length > 128)
          throw Error("Check locked start page");
        while (pages.length + 1 < t.geometryLock.first)
          generated("Reserved for locked spread");
      }
      const previous = pages.at(-1);
      const master = JSON.stringify([
        t.w,
        t.h,
        t.margin,
        t.gutter,
        t.columns,
        t.channel,
        t.paper,
        t.printPaper,
        t.background,
        t.backgroundSpec,
        t.bleed,
      ]);
      const token = JSON.stringify([d.id, d.parts[0]?.id]);
      const cursor = (previous?.occupied || 0) + Math.max(0, t.separation);
      const reserved = previous?.reserved || 0;
      const canJoin =
        t.start === "continuous" &&
        previous?.master === master &&
        cursor + t.size * t.leading * 2 < t.h - t.margin - reserved &&
        !["plate", "crossover"].includes(t.wrap) &&
        !t.layers?.length;
      function resolve(incoming?: { y: number; foot: number }) {
        const key = JSON.stringify([
          t,
          d.parts.length,
          d.continuation,
          d.offset,
          d.volumeTitle,
          (pages.length + (incoming ? 0 : 1)) % 2,
          incoming,
        ]);
        const cacheId = token + (incoming ? "shared" : "fresh");
        let fragment = cache.get(cacheId);
        if (fragment?.key !== key) {
          fragment = {
            key,
            pages: compose(
              { ...d, firstFolio: pages.length + (incoming ? 0 : 1), incoming },
              s,
            ),
          };
          cache.set(cacheId, fragment);
        }
        return fragment.pages;
      }
      let join = !!canJoin;
      let leaves = resolve(join ? { y: cursor, foot: reserved } : undefined);
      if (join) {
        const first = leaves[0],
          body = first.ops.filter((o) => !o.furniture);
        // Reject an orphan heading, split opener, or a layer intruding on the previous work.
        if (
          !body.length ||
          body.some((o) => o.y - (o.size || 0) * 0.8 < cursor - 2) ||
          first.occupied! > t.h - t.margin - reserved ||
          (leaves.length > 1 &&
            d.parts.length &&
            !body.some((o) => o.part_id === d.parts[0].id)) ||
          (t.keepTogether && leaves.length > 1)
        ) {
          join = false;
          leaves = resolve();
        }
      }
      if (!d.continuation && !t.omitContents)
        toc.push({
          id: d.id,
          title: d.title,
          page: pages.length + (join ? 0 : 1),
        });
      for (const local of leaves) {
        const shared = join && local.index === 0;
        const folio = pages.length + (shared ? 0 : 1);
        const n =
          shared && previous!.owners?.[d.id] !== undefined
            ? previous!.owners[d.id]
            : counts.get(d.id) || 0;
        const p: Page = {
          ...local,
          master,
          owners: { [d.id]: n },
          index: n,
          folio,
          issues: [...local.issues],
          ops: local.ops
            .map((o: any) => {
              if (o.runningTemplate) {
                const tpl = o.runningTemplate;
                const isVerso = folio % 2 === 0;
                const rawTpl = isVerso ? tpl.verso : tpl.recto;
                const txt = renderRunningToken(rawTpl, {
                  ...tpl.ctx,
                  folio,
                  folioStyle: tpl.folioStyle,
                  uppercase: tpl.uppercase,
                });
                if (!txt) return null;
                const face = fonts[o.font] || fonts[0];
                const tw =
                  face.getAdvanceWidth(txt, o.size) +
                  (o.tracking || 0) * Array.from(txt).length;
                const gutterShift = t.gutter && folio % 2 === 1 ? t.gutter : 0;
                const mVal = tpl.m ?? t.margin;
                const gVal = tpl.gutter ?? (t.gutter || 0);
                const xPos =
                  o.runningSlot === "left"
                    ? mVal + gutterShift
                    : o.runningSlot === "right"
                      ? local.w - mVal - gVal + gutterShift - tw
                      : local.w / 2 - tw / 2;
                return {
                  ...o,
                  text: txt,
                  w: Math.round(tw * 1000) / 1000,
                  x: Math.round(xPos * 1000) / 1000,
                };
              }
              if (o.part === "folio")
                return {
                  ...o,
                  text: String(folio),
                  x:
                    local.w / 2 -
                    (fonts[o.font] || fonts[0]).getAdvanceWidth(
                      String(folio),
                      o.size,
                    ) /
                      2,
                };
              if (
                t.gutter &&
                folio % 2 === 1 &&
                o.x >= t.margin &&
                o.x + o.w <= local.w - t.margin - t.gutter + 1
              )
                return {
                  ...o,
                  x: o.x + t.gutter,
                  transforms: o.transforms?.map((q: any) => ({
                    ...q,
                    x: q.x + t.gutter,
                  })),
                };
              return o;
            })
            .filter(Boolean),
        };
        if (
          t.geometryLock &&
          (t.geometryLock.first + n !== folio || t.geometryLock.pages <= n)
        )
          p.issues.push("Geometry lock · " + d.id);
        if (p.w !== base.w || p.h !== base.h)
          p.issues.push("Inconsistent trim");
        if (t.extent && n + 1 > t.extent)
          p.issues.push("Exceeds planned extent");
        if (
          t.insertAfter &&
          !docs.some(
            (parent) =>
              parent.id === t.insertAfter.document &&
              parent.parts.some((a: any) => a.id === t.insertAfter.part),
          )
        )
          p.issues.push("Detached insertion");
        if (shared) {
          const prior = previous!;
          prior.ops.push(...p.ops.filter((o) => !o.furniture));
          prior.owners![d.id] = n;
          prior.issues.push(...p.issues);
          prior.occupied = Math.max(prior.occupied!, p.occupied!);
          prior.reserved = Math.max(prior.reserved!, p.reserved!);
        } else pages.push(p);
        counts.set(d.id, n + 1);
        if (base.index) {
          const prefix = s.orders.length > 1 ? `${roman(vol)}·` : "";
          const add = (term: string) => {
            term = base.synonyms?.[term] ?? term;
            if (!term) return;
            if (!index.has(term)) index.set(term, new Set());
            index.get(term)!.add(`${prefix}${folio}`);
          };
          if (!n)
            for (const term of t.indexTerms || d.indexTerms || [d.title])
              add(term);
          for (const op of p.ops)
            for (const term of t.parts?.[op.part]?.indexTerms || []) add(term);
        }
      }
    }
    for (const [id, count] of counts) {
      const lock = s.design[id]?.geometryLock;
      if (lock && count !== lock.pages)
        pages
          .find((p) => owns(p, id))
          ?.issues.push("Geometry lock · extent changed for " + id);
    }
    function directory(kind: string, items: any[]) {
      items.forEach((entry, i) => {
        const r = i % rows,
          p =
            kind === "Contents"
              ? pages[Math.floor(i / rows)]
              : r
                ? pages.at(-1)!
                : generated(kind);
        const x = base.margin + (p.folio! % 2 ? base.gutter : 0),
          right = x + base.w - 2 * base.margin - base.gutter;
        function label(
          text: string,
          x: number,
          y: number,
          size: number,
          font = 0,
        ) {
          p.ops.push({
            type: "text",
            text,
            x,
            y,
            size,
            font,
            color: font ? base.accent : base.ink,
            w: fonts[font].getAdvanceWidth(text, size),
            tracking: 0,
            destination: parseDestination(entry.page),
          });
        }
        if (!r) label(kind, x, base.margin + 20, 22, 1);
        const y = base.margin + 52 + r * 21,
          num = String(entry.page),
          end = right - fonts[0].getAdvanceWidth(num, 10);
        let title = entry.title;
        while (
          title.length &&
          fonts[0].getAdvanceWidth(title, 10) > end - x - 18
        )
          title = title.slice(0, -1);
        if (!title) p.issues.push("Directory overflow");
        label(title + (title !== entry.title ? "…" : ""), x, y, 10);
        label(num, end, y, 10);
      });
    }
    if (base.contents) directory("Contents", toc);
    if (base.illustrations)
      directory(
        "Illustrations",
        pages.flatMap((p) =>
          p.ops
            .filter((o) => o.asset && o.slot !== "background")
            .map((o) => ({
              title:
                book.docs[o.owner]?.slots?.find((a: any) => a.id === o.slot)
                  ?.caption ||
                book.docs[o.owner]?.title ||
                o.slot,
              page: p.folio,
            })),
        ),
      );
    if (base.index) {
      if (resolveLocators && s.orders.length > 1) {
        for (let ov = 0; ov < s.orders.length; ov++) {
          if (ov === vol) continue;
          const otherPages = paginate(book, s, ov, false).pages;
          const prefix = `${roman(ov)}·`;
          const seenDocs = new Set<string>();
          for (const opage of otherPages) {
            for (const ownerId of Object.keys(opage.owners || (opage.id ? { [opage.id]: 0 } : {}))) {
              const odoc = book.docs[ownerId];
              if (!odoc) continue;
              const ot = style(odoc, s);
              const addOther = (term: string) => {
                term = base.synonyms?.[term] ?? term;
                if (!term) return;
                if (!index.has(term)) index.set(term, new Set());
                index.get(term)!.add(`${prefix}${opage.folio}`);
              };
              if (!seenDocs.has(ownerId)) {
                seenDocs.add(ownerId);
                for (const term of ot.indexTerms || odoc.indexTerms || [odoc.title])
                  addOther(term);
              }
              for (const op of opage.ops)
                for (const term of ot.parts?.[op.part]?.indexTerms || []) addOther(term);
            }
          }
        }
      }
      directory(
        "Index",
        Array.from(index, ([title, refs]) => ({
          title,
          page: [...refs].join(", "),
        })).sort((a, b) => a.title.localeCompare(b.title, "en")),
      );
    }
    if (
      Number.isInteger(base.signature) &&
      base.signature > 1 &&
      base.signature <= 128
    )
      while (pages.length % base.signature) generated("Blank");
    if (resolveLocators)
      locate(pages, vol, s, (v) => paginate(book, s, v, false).pages);
    return { pages, toc };
  };
}
export function spread(pages: Page[], target: Page) {
  const at = pages.indexOf(target);
  if (at < 0) return pages.slice(0, 1);
  if (typeof target.folio === "number") {
    if (target.folio % 2 === 0) {
      return pages[at + 1]?.folio === target.folio + 1
        ? [target, pages[at + 1]]
        : [target];
    }
    return pages[at - 1]?.folio === target.folio - 1
      ? [pages[at - 1], target]
      : [target];
  }
  if (at === 0) return pages.slice(0, 1);
  const start = at % 2 ? at : at - 1;
  return pages.slice(start, start + 2);
}

export function owns(p: Page, id: string) {
  return p.id === id || p.owners?.[id] !== undefined;
}
export function isolate(p: Page, id: string): Page {
  return { ...p, id, index: p.owners?.[id] ?? p.index, focus: id };
}
