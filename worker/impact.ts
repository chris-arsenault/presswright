import { createHash } from "node:crypto";
import { volumeComposer } from "../web/volume";

export function impact(
  book: any,
  baseline: any,
  proposed: any,
  volume?: number,
  original = book,
) {
  const paginate = volumeComposer();
  function summarize(s: any, book: any) {
    const totals: number[] = [],
      works = new Map<string, any>();
    for (let v = 0; v < s.orders.length; v++) {
      if (volume !== undefined && volume !== v) continue;
      const { pages } = paginate(book, s, v);
      totals[v] = pages.length;
      for (const p of pages) {
        for (const id of Object.keys(p.owners || {})) {
          const work = works.get(id) || {
            volume: v,
            folios: [],
            layout: [],
            furniture: [],
            issues: [],
          };
          const digest = (ops: any[]) =>
            createHash("sha256").update(JSON.stringify(ops)).digest("hex");
          work.folios.push(p.folio);
          work.layout.push(digest(p.ops.filter((o) => o.owner === id)));
          work.furniture.push(
            digest(p.ops.filter((o) => o.furniture && o.part !== "folio")),
          );
          work.issues.push(...p.issues);
          works.set(id, work);
        }
      }
    }
    return { totals, works };
  }
  const before = summarize(baseline, original),
    after = summarize(proposed, book);
  const changes = [];
  for (const id of new Set([...before.works.keys(), ...after.works.keys()])) {
    const a = before.works.get(id),
      b = after.works.get(id);
    const reasons = [];
    if (!a || !b || a.volume !== b.volume) reasons.push("volume");
    if (a?.folios.join() !== b?.folios.join()) reasons.push("pagination");
    if (a?.layout.join() !== b?.layout.join()) reasons.push("layout");
    if (a?.furniture.join() !== b?.furniture.join())
      reasons.push("running matter");
    if (a?.issues.join() !== b?.issues.join()) reasons.push("diagnostics");
    if (reasons.length)
      changes.push({
        id,
        reasons,
        before: a?.folios,
        after: b?.folios,
        volume: b?.volume,
        issues: b?.issues,
        locked: !!baseline.design[id]?.locked,
        review: baseline.design[id]?.review,
      });
  }
  return { before: before.totals, after: after.totals, changes };
}
