import { bindDocument, fonts, slicePartRange, style, type Page } from "./engine";

// A reference occupies one fixed-height line. Looking up the final number can
// change its ink but never the page count, even for reciprocal references.
export function locate(
  pages: Page[],
  vol: number,
  s: any,
  getPages: (v: number) => Page[],
) {
  const cache = new Map<number, Map<string, number>>();
  function destination(id: string, part?: string) {
    const v = s.orders.findIndex((order: string[]) => order.includes(id));
    if (v < 0) return;
    if (!cache.has(v)) {
      const locations = new Map<string, number>();
      function add(key: string, folio: number) {
        if (!locations.has(key)) locations.set(key, folio);
      }
      for (const page of v === vol ? pages : getPages(v)) {
        for (const key of Object.keys(page.owners || {}))
          add(JSON.stringify([key]), page.folio!);
        for (const op of page.ops)
          if (op.part_id)
            add(JSON.stringify([op.owner, op.part_id]), page.folio!);
      }
      cache.set(v, locations);
    }
    const folio = cache.get(v)!.get(JSON.stringify(part ? [id, part] : [id]));
    if (folio) return { volume: v, folio, id, part };
  }
  for (const p of pages) {
    p.ops = p.ops.map((o) => {
      if (!o.locator) return o;
      const ref = o.locator,
        dest = destination(ref.id, ref.part);
      const text =
        (ref.label || "See") +
        " " +
        (dest
          ? (dest.volume === vol ? "" : "vol. " + (dest.volume + 1) + ", ") +
            "p. " +
            dest.folio
          : "[unresolved]");
      const w = fonts[o.font].getAdvanceWidth(text, o.size);
      if (!dest) p.issues.push("Broken reference · " + ref.id);
      if (w > o.w) p.issues.push("Reference overflow · " + ref.id);
      return { ...o, text, w, destination: dest };
    });
  }
}

export function audit(book: any, s: any, pages: Page[], ids: string[]) {
  const tally = {
    passages: { placed: 0, expected: 0 },
    notes: { placed: 0, expected: 0 },
    pictures: { placed: 0, expected: 0 },
  };
  const found = new Set<string>(),
    first = new Map<string, number>();
  const issues: any[] = [];
  for (const p of pages) {
    for (const id of Object.keys(p.owners || {}))
      if (!first.has(id)) first.set(id, p.folio!);
    for (const o of p.ops) {
      if (!o.owner) continue;
      if (o.part_id)
        found.add(JSON.stringify([o.owner, "passages", o.part_id]));
      if (o.note && o.text)
        found.add(JSON.stringify([o.owner, "notes", o.note]));
      if (o.asset) found.add(JSON.stringify([o.owner, "pictures", o.slot]));
    }
  }
  for (const id of ids) {
    const rawDoc = book.docs[id],
      t = style(rawDoc, s),
      range = s.design?.[id]?.partRange,
      d =
        Array.isArray(range) && range.length === 2
          ? slicePartRange(bindDocument(rawDoc, s), range)
          : rawDoc;
    function check(kind: keyof typeof tally, key: string) {
      tally[kind].expected++;
      if (found.has(JSON.stringify([id, kind, key]))) tally[kind].placed++;
      else
        issues.push({
          id,
          page: first.get(id),
          binding: key,
          issues: ["Missing " + kind + " binding · " + key],
        });
    }
    for (const p of d.parts)
      if (p.body.trim() && p.body.trim() !== "---") check("passages", p.id);
    for (const n of d.notes) check("notes", n.id);
    if (
      t.imageRequired ||
      (!d.slots.length &&
        (t.image || d.art[0]) &&
        t.wrap !== "hidden" &&
        !t.omit?.lead)
    )
      check("pictures", "lead");
    d.slots.forEach((a: any, i: number) => {
      const opener = !i && !["inline", "plate-inline"].includes(a.role);
      if ((opener && t.imageRequired) || a.required === false) return;
      check("pictures", opener ? "lead" : a.id);
    });
  }
  return { tally, issues };
}

// Suggest repairs without modifying the source or the accepted print binding.
export function suggestions(d: any, item: any) {
  const words = (t: string) =>
    new Set(
      t
        .normalize("NFC")
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) || [],
    );
  const needle = words(item.anchor || "");
  return d.parts
    .map((p: any, i: number) => {
      const tokens = words(p.body);
      const common = [...needle].filter((k) => tokens.has(k)).length;
      const score =
        (common / Math.max(1, needle.size)) * 0.85 +
        (common / Math.max(1, tokens.size)) * 0.15;
      const first = p.body
        .toLowerCase()
        .indexOf((item.anchor || "").toLowerCase());
      const start = Math.max(0, first - 50);
      return {
        part: p.id,
        index: i,
        score,
        excerpt: p.body.slice(start, start + 220),
      };
    })
    .filter((r: any) => r.score > 0.08)
    .sort((a: any, b: any) => b.score - a.score || a.index - b.index)
    .slice(0, 4);
}
