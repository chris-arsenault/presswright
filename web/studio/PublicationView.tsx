import React, { useMemo, useState } from "react";
import { BookOpen, CheckCircle2, Layers, MessageSquare, Search, ShieldCheck, X } from "lucide-react";
import { mediaUrl } from "../api";
import { defaults, names } from "../engine";
import { useStudio } from "../store";
import { MediaImg } from "./ArtDeck";
import { SwatchPicker } from "./Scrubber";

export function PublicationView() {
  const { book, draft, patchSettings, setVol, setView, openDoc, setRail } = useStudio();
  const [indexQuery, setIndexQuery] = useState("");

  const volumes: string[] = draft.volumes || book.volumes || [];
  const s = { ...defaults, ...(draft.settings || {}) };
  const allFonts = [...names, ...(book.fonts || []), ...(draft.fonts || [])];

  const crossIndex = useMemo(() => {
    const terms = new Map<string, Array<{ id: string; vol: number; title: string }>>();
    const synonyms = s.synonyms || {};
    (draft.orders || []).forEach((order: string[], v: number) => {
      for (const id of order) {
        const d = book.docs?.[id];
        if (!d) continue;
        const local = draft.design?.[id] || {};
        const docTerms = [
          ...(local.indexTerms || d.indexTerms || [d.title]),
          ...Object.values(local.parts || {}).flatMap((p: any) => p.indexTerms || []),
        ];
        for (const raw of docTerms) {
          const term = synonyms[raw] ?? raw;
          if (!term) continue;
          if (!terms.has(term)) terms.set(term, []);
          const list = terms.get(term)!;
          if (!list.some((x) => x.id === id)) list.push({ id, vol: v, title: d.title });
        }
      }
    });
    const q = indexQuery.trim().toLowerCase();
    return [...terms.entries()]
      .filter(([term]) => !q || term.toLowerCase().includes(q))
      .sort((a, b) => a[0].localeCompare(b[0], "en"));
  }, [book, draft, s.synonyms, indexQuery]);

  const threads: any[] = draft.threads || [];
  const openThreads = threads.filter((t) => t.status === "open" || t.status === "ready");
  const releases = Object.entries(draft.releases || {});

  return (
    <div className="production scroll">
      <small>Publication Overview · r{draft.revision}</small>
      <h1>{book.title}</h1>

      <div className="pub-covers">
        {volumes.map((vName, v) => {
          const order: string[] = draft.orders?.[v] || [];
          const coverSpec = s.covers?.[v] || {};
          const firstDoc = book.docs?.[order[0]];
          const hero =
            coverSpec.coverAsset ||
            draft.design?.[order[0]]?.image ||
            firstDoc?.slots?.[0]?.asset ||
            firstDoc?.art?.[0];
          const approved = order.filter((id) => draft.design?.[id]?.review === "Approved").length;
          const vOpen = openThreads.filter((t) => order.includes(t.id)).length;
          return (
            <div key={v} className="pub-cover-card">
              <div
                className="cover-mock"
                style={{ background: s.ink, color: s.paper, borderColor: s.accent }}
                onClick={() => {
                  setVol(v);
                  setView("Storyboard");
                }}
              >
                {hero && <MediaImg src={mediaUrl(hero)} />}
                <div className="cover-caption">
                  <small>Volume {v + 1}</small>
                  <strong>{vName}</strong>
                  <span>{book.title}</span>
                </div>
              </div>
              <div className="pub-cover-meta">
                <span>
                  <Layers /> {order.length} works · {approved}/{order.length} approved
                </span>
                <span>
                  <MessageSquare /> {vOpen} open reviews
                </span>
                <div className="row">
                  <button
                    className="primary"
                    onClick={() => {
                      setVol(v);
                      setView("Proof");
                    }}
                  >
                    <BookOpen /> Open Proof
                  </button>
                  <button
                    className="outline"
                    onClick={() => {
                      setVol(v);
                      setView("Storyboard");
                    }}
                  >
                    Storyboard
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="prod-grid">
        <section className="prod-card">
          <h3>Shared Edition System</h3>
          <small className="section-head">Base Typeface</small>
          <div className="font-pills">
            {allFonts.map((f, i) => (
              <button
                key={f}
                className={s.font === i ? "active" : ""}
                onClick={() => patchSettings({ font: i }, "Edition base font")}
              >
                {f.replace(/\.(ttf|otf)$/i, "").replace(/_/g, " ")}
              </button>
            ))}
          </div>
          <SwatchPicker
            label="Edition Ink"
            value={s.ink}
            onChange={(ink) => patchSettings({ ink }, "Edition ink")}
          />
          <SwatchPicker
            label="Edition Accent"
            value={s.accent}
            onChange={(accent) => patchSettings({ accent }, "Edition accent")}
          />
          <SwatchPicker
            label="Paper Tint"
            value={s.paper}
            onChange={(paper) => patchSettings({ paper }, "Edition paper")}
          />
        </section>

        <section className="prod-card">
          <h3>Release &amp; Review Readiness</h3>
          <div className="readiness-list">
            <div className="row">
              <span>
                <MessageSquare /> Open review threads
              </span>
              <button className="outline" onClick={() => setRail("Review")}>
                {openThreads.length} open
              </button>
            </div>
            <div className="row">
              <span>
                <ShieldCheck /> Unresolved source bindings
              </span>
              <strong>{(draft.reconciliation || []).filter((r: any) => !r.resolved).length}</strong>
            </div>
            <div className="row">
              <span>
                <CheckCircle2 /> Frozen releases
              </span>
              <strong>{releases.length}</strong>
            </div>
          </div>
          <button className="primary" onClick={() => setView("Production")}>
            Open Production &amp; Release
          </button>
        </section>
      </div>

      <section className="prod-card">
        <div className="row">
          <h3>Cross-Volume Index ({crossIndex.length} terms)</h3>
          <div className="search" style={{ width: 240 }}>
            <Search />
            <input
              placeholder="Search index across all volumes…"
              value={indexQuery}
              onChange={(e) => setIndexQuery(e.target.value)}
            />
          </div>
        </div>
        <div className="cross-index-grid">
          {crossIndex.slice(0, 120).map(([term, refs]) => (
            <div key={term} className="index-entry">
              <strong>{term}</strong>
              <div className="row">
                {refs.map((r) => (
                  <button
                    key={r.id}
                    className="ghost-sm"
                    title={r.title}
                    onClick={() => openDoc(r.id)}
                  >
                    Vol {r.vol + 1} · {r.title.slice(0, 18)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function FocusJumpModal() {
  const { book, draft, jumpOpen, setJumpOpen, openDoc, setTarget } = useStudio();
  const [query, setQuery] = useState("");

  const results = useMemo(() => {
    if (!jumpOpen || !book || !draft) return [];
    const q = query.trim().toLowerCase();
    const out: Array<{
      kind: "work" | "note";
      id: string;
      vol: number;
      title: string;
      sub: string;
      noteId?: string;
    }> = [];
    (draft.orders || []).forEach((order: string[], vol: number) => {
      for (const id of order) {
        const d = book.docs?.[id];
        if (!d) continue;
        const hay = `${d.title} ${d.heading || ""} ${d.group || ""} ${d.kind || ""}`.toLowerCase();
        if (!q || hay.includes(q)) {
          out.push({
            kind: "work",
            id,
            vol,
            title: d.title,
            sub: `Vol ${vol + 1} · ${d.group || d.kind}`,
          });
        }
        if (q.length >= 2) {
          for (const n of d.notes || []) {
            if ((n.text || "").toLowerCase().includes(q)) {
              out.push({
                kind: "note",
                id,
                vol,
                title: n.text.slice(0, 64),
                sub: `Note in ${d.title}`,
                noteId: n.id,
              });
            }
          }
        }
      }
    });
    return out.slice(0, 24);
  }, [jumpOpen, book, draft, query]);

  if (!jumpOpen) return null;

  return (
    <div className="modal-backdrop" onClick={() => setJumpOpen(false)}>
      <div className="jump-modal" onClick={(e) => e.stopPropagation()}>
        <div className="jump-input">
          <Search />
          <input
            autoFocus
            placeholder="Jump to any work, heading, or note across all volumes…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setJumpOpen(false);
              if (e.key === "Enter" && results[0]) {
                openDoc(results[0].id);
                if (results[0].noteId) {
                  setTarget({ owner: results[0].id, note: results[0].noteId, page: 0 });
                }
                setJumpOpen(false);
                setQuery("");
              }
            }}
          />
          <button className="ghost-sm" onClick={() => setJumpOpen(false)}>
            <X />
          </button>
        </div>
        <div className="jump-list">
          {results.map((item, i) => (
            <button
              key={`${item.kind}-${item.id}-${item.noteId || i}`}
              className="jump-item"
              onClick={() => {
                openDoc(item.id);
                if (item.noteId) {
                  setTarget({ owner: item.id, note: item.noteId, page: 0 });
                }
                setJumpOpen(false);
                setQuery("");
              }}
            >
              <strong>{item.title}</strong>
              <small>{item.sub}</small>
            </button>
          ))}
          {!results.length && <p className="empty">No matching works or notes.</p>}
        </div>
      </div>
    </div>
  );
}
