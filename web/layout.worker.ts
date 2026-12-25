import { init } from "./engine";
import { volumeComposer, owns, isolate } from "./volume";
let book: any,
  compose = volumeComposer();
self.onmessage = ({ data }) => {
  try {
    if (data.fonts) {
      init(data.fonts);
      compose = volumeComposer();
      return;
    }
    if (data.book) book = data.book;
    const { pages, toc } = compose(book, data.s, data.vol);
    const local = pages
      .filter((p) => owns(p, data.id))
      .map((p) => isolate(p, data.id));
    const totals = new Map();
    for (const p of pages)
      for (const id of Object.keys(p.owners || {})) {
        const stats = totals.get(id) || {
          images: new Set(),
          notes: new Set(),
          issues: 0,
        };
        for (const o of p.ops)
          if (o.owner === id) {
            if (o.asset && o.slot !== "background" && !o.layer)
              stats.images.add(o.slot);
            if (o.note) stats.notes.add(o.note);
          }
        stats.issues += p.issues.length;
        totals.set(id, stats);
      }
    self.postMessage({
      inventory: Object.fromEntries(
        [...totals].map(([id, v]) => [
          id,
          { images: v.images.size, notes: v.notes.size, issues: v.issues },
        ]),
      ),
      key: data.key,
      pages: local,
      physical: data.context ? pages : [],
      toc,
      total: pages.length,
      tiles: data.tiles ? pages.slice(data.offset, data.offset + 24) : [],
    });
  } catch (e) {
    self.postMessage({ key: data.key, error: String(e) });
  }
};
