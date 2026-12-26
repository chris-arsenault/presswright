import { compose as composeDoc, init } from "./engine";
import { volumeComposer, owns, isolate } from "./volume";
import { runLocalPreflight } from "./preflight";

let book: any,
  compose = volumeComposer();
const cachedFolios = new Map<string, number>();

self.onmessage = ({ data }) => {
  try {
    if (data.fonts) {
      init(data.fonts);
      compose = volumeComposer();
      return;
    }
    if (data.book) {
      book = data.book;
      cachedFolios.clear();
    }
    if (!book) return;

    // Fast single-work path for 60 FPS live scrubbing (< 2ms instead of full 345-work book).
    if (
      data.fast &&
      !data.context &&
      !data.sandbox &&
      data.id &&
      book?.docs?.[data.id]
    ) {
      const startFolio = cachedFolios.get(data.id) || 1;
      const doc = {
        ...book.docs[data.id],
        printVolume: data.vol,
        bookTitle: book.title || data.s?.settings?.runningTitle || "",
        structure: data.s?.design?.[data.id]?.structure ?? book.docs[data.id].structure,
        volumeTitle: data.s?.volumes?.[data.vol] || book.volumes?.[data.vol],
        firstFolio: startFolio,
      };
      const fastPages = composeDoc(doc, data.s).map((p, i) => ({
        ...p,
        folio: startFolio + i,
        owners: { [data.id]: i },
        focus: data.id,
      }));
      self.postMessage({
        key: data.key,
        fast: true,
        pages: fastPages,
      });
      return;
    }

    const { pages, toc } = compose(book, data.s, data.vol);
    for (const p of pages) {
      for (const id of Object.keys(p.owners || {})) {
        if (!cachedFolios.has(id) || (p.folio ?? 0) < (cachedFolios.get(id) ?? Infinity)) {
          if (typeof p.folio === "number") cachedFolios.set(id, p.folio);
        }
      }
    }
    const local = pages
      .filter((p) => owns(p, data.id))
      .map((p) => isolate(p, data.id))
      .sort((a, b) => (a.folio ?? 0) - (b.folio ?? 0));

    let isolatedPages: any[] = local;
    if (!data.context && !data.sandbox && data.includeFacing && local.length > 0) {
      const firstFolio = local[0]?.folio;
      if (typeof firstFolio === "number" && firstFolio > 1 && firstFolio % 2 === 1) {
        const prevPage = pages.find((p) => p.folio === firstFolio - 1);
        if (prevPage && !owns(prevPage, data.id)) {
          isolatedPages = [{ ...isolate(prevPage, data.id), facingNeighbor: true }, ...local];
        }
      }
    }

    let sandboxPages: any[] = [];
    let sandboxFit: { sandboxCount: number; actualCount: number; fits: boolean } | null = null;
    if (data.sandbox && data.id && book?.docs?.[data.id]) {
      const unconstrainedState = {
        ...data.s,
        design: {
          ...data.s.design,
          [data.id]: {
            ...(data.s.design?.[data.id] || {}),
            start: "any",
            geometryLock: undefined,
          },
        },
      };
      sandboxPages = composeDoc(
        {
          ...book.docs[data.id],
          printVolume: data.vol,
          firstFolio: 1,
        },
        unconstrainedState,
      ).map((p, i) => ({ ...p, folio: i + 1, owners: { [data.id]: i } }));
      const extent = data.s.design?.[data.id]?.extent;
      sandboxFit = {
        sandboxCount: sandboxPages.length,
        actualCount: local.length,
        fits: extent ? sandboxPages.length <= extent : sandboxPages.length <= Math.max(1, local.length),
      };
    }

    const totals = new Map<string, any>();
    for (const p of pages)
      for (const id of Object.keys(p.owners || {})) {
        const stats = totals.get(id) || {
          images: new Set(),
          notes: new Set(),
          issues: 0,
          firstFolio: p.folio,
          pages: 0,
        };
        stats.pages += 1;
        for (const o of p.ops)
          if (o.owner === id) {
            if (o.asset && o.slot !== "background" && !o.layer)
              stats.images.add(o.slot);
            if (o.note) stats.notes.add(o.note);
          }
        stats.issues += p.issues.length;
        totals.set(id, stats);
      }

    const volDocs = (data.s.orders?.[data.vol] || [])
      .map((id: string) => book.docs?.[id])
      .filter(Boolean);
    const diagnostics = runLocalPreflight(
      book,
      data.s,
      pages,
      volDocs,
      data.dimensions,
    );

    const offset = Math.max(0, Number(data.offset || 0));
    const limit = Math.max(1, Math.min(200, Number(data.limit || 48)));

    self.postMessage({
      inventory: Object.fromEntries(
        [...totals].map(([id, v]) => [
          id,
          {
            images: v.images.size,
            notes: v.notes.size,
            issues: v.issues,
            firstFolio: v.firstFolio,
            pages: v.pages,
          },
        ]),
      ),
      key: data.key,
      pages: data.sandbox ? sandboxPages : isolatedPages,
      sandboxFit,
      physical: data.context ? pages : [],
      toc,
      total: pages.length,
      diagnostics,
      tiles: data.tiles ? pages.slice(offset, offset + limit) : [],
    });
  } catch (e) {
    self.postMessage({ key: data.key, error: String(e) });
  }
};
