import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  Layers,
  Lock,
  MessageSquare,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { mediaUrl } from "../api";
import { defaults, names } from "../engine";
import { useStudio } from "../store";
import { MediaImg } from "./ArtDeck";
import { SwatchPicker } from "./Scrubber";

export function PublicationView() {
  const { book, draft, patchSettings, setVol, setView, openTemplates, openDoc, setRail } =
    useStudio();
  const [indexQuery, setIndexQuery] = useState("");
  const [aliasInput, setAliasInput] = useState("");
  const [canonicalInput, setCanonicalInput] = useState("");

  const volumes: string[] = draft.volumes || book.volumes || [];
  const s = { ...defaults, ...(draft.settings || {}) };
  const allFonts = Array.from(new Set([...names, ...(book.fonts || []), ...(draft.fonts || [])]));

  const lockedWorks = useMemo(() => {
    const design = draft.design || {};
    return Object.entries(design)
      .filter(([, d]: [string, any]) => Boolean(d?.locked))
      .map(([id]) => ({
        id,
        title: book.docs?.[id]?.title || id,
      }));
  }, [book.docs, draft.design]);
  const hasLockedWorks = lockedWorks.length > 0;

  const totalWorks = useMemo(
    () => (draft.orders || []).reduce((acc: number, o: string[]) => acc + (o?.length || 0), 0),
    [draft.orders],
  );

  const synonymEntries = useMemo(
    () =>
      Object.entries(draft.settings?.synonyms || {})
        .filter(
          (entry): entry is [string, string] =>
            Boolean(entry[0]) && typeof entry[1] === "string" && Boolean(entry[1]),
        )
        .sort((a, b) => a[0].localeCompare(b[0], "en")),
    [draft.settings?.synonyms],
  );

  const allCrossIndex = useMemo(() => {
    const terms = new Map<string, Array<{ id: string; vol: number; title: string }>>();
    const synonyms = draft.settings?.synonyms || {};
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
    return [...terms.entries()].sort((a, b) => a[0].localeCompare(b[0], "en"));
  }, [book, draft]);

  const crossIndex = useMemo(() => {
    const q = indexQuery.trim().toLowerCase();
    if (!q) return allCrossIndex;
    return allCrossIndex.filter(
      ([term, refs]) =>
        term.toLowerCase().includes(q) || refs.some((r) => r.title.toLowerCase().includes(q)),
    );
  }, [allCrossIndex, indexQuery]);

  const addSynonym = () => {
    const alias = aliasInput.trim();
    const canonical = canonicalInput.trim();
    if (!alias || !canonical || alias === canonical) return;
    patchSettings({ synonyms: { [alias]: canonical } }, `Merge index alias "${alias}"`);
    setAliasInput("");
    setCanonicalInput("");
  };

  const removeSynonym = (alias: string) => {
    patchSettings({ synonyms: { [alias]: null } }, `Remove index alias "${alias}"`);
  };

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
          {hasLockedWorks && (
            <div
              className="warn-line"
              role="status"
              style={{ flexDirection: "column", alignItems: "flex-start" }}
            >
              <div className="row" style={{ gap: 6, justifyContent: "flex-start" }}>
                <Lock />
                <strong>
                  {lockedWorks.length} locked {lockedWorks.length === 1 ? "work" : "works"} in this
                  edition
                </strong>
              </div>
              <span>
                Locked works protect their local overrides and block saving shared typeface, ink,
                accent, or paper changes that would affect them. Unlock them first if a shared
                update should apply.
              </span>
              <div className="row wrap-chips">
                {lockedWorks.slice(0, 4).map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className="ghost-sm"
                    title={`Open locked work: ${w.title}`}
                    onClick={() => openDoc(w.id)}
                  >
                    <Lock /> {w.title.length > 22 ? `${w.title.slice(0, 22)}…` : w.title}
                  </button>
                ))}
                {lockedWorks.length > 4 && <small>+{lockedWorks.length - 4} more</small>}
              </div>
            </div>
          )}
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

          <small className="section-head">Custom Edition Masters</small>
          <div className="row">
            <select
              aria-label="Edition background"
              value={draft.settings?.backgroundTemplate || ""}
              onChange={(e) =>
                patchSettings(
                  { backgroundTemplate: e.target.value || null },
                  "Set edition background",
                )
              }
            >
              <option value="">Background: None</option>
              {Object.keys(draft.settings?.backgrounds || {}).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <button className="outline" onClick={() => openTemplates("backgrounds")}>
              Design Backgrounds
            </button>
          </div>
          <div className="row">
            <select
              aria-label="Edition chapter header"
              value={draft.settings?.chapterHeaderTemplate || ""}
              onChange={(e) =>
                patchSettings(
                  { chapterHeaderTemplate: e.target.value || null },
                  "Set edition chapter header",
                )
              }
            >
              <option value="">Chapter Header: Default</option>
              {Object.keys(draft.settings?.chapterHeaders || {}).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <button className="outline" onClick={() => openTemplates("chapterHeaders")}>
              Design Headers
            </button>
          </div>
          <div className="row">
            <select
              aria-label="Edition running header"
              value={draft.settings?.runningHeaderTemplate || ""}
              onChange={(e) =>
                patchSettings(
                  { runningHeaderTemplate: e.target.value || null },
                  "Set edition running header",
                )
              }
            >
              <option value="">Running Header: Default</option>
              {Object.keys(draft.settings?.runningHeaders || {}).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <select
              aria-label="Edition running footer"
              value={draft.settings?.runningFooterTemplate || ""}
              onChange={(e) =>
                patchSettings(
                  { runningFooterTemplate: e.target.value || null },
                  "Set edition running footer",
                )
              }
            >
              <option value="">Running Footer: Default</option>
              {Object.keys(draft.settings?.runningFooters || {}).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <button className="primary" onClick={() => openTemplates("templates")}>
            Open Templates &amp; Backgrounds Studio →
          </button>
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
        <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
          <div>
            <h3 style={{ margin: 0 }}>Cross-Volume Index ({crossIndex.length} terms)</h3>
            <small>
              {volumes.length} {volumes.length === 1 ? "volume" : "volumes"} · {totalWorks}{" "}
              {totalWorks === 1 ? "work" : "works"} · {synonymEntries.length}{" "}
              {synonymEntries.length === 1 ? "synonym" : "synonyms"}
            </small>
          </div>
          <div className="search" style={{ width: 240, marginBottom: 0 }}>
            <Search />
            <input
              placeholder="Search index across all volumes…"
              value={indexQuery}
              onChange={(e) => setIndexQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="sync-card" style={{ marginTop: 4 }}>
          <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            <small className="section-head">
              Synonym Merges ({synonymEntries.length})
            </small>
            <div className="row" style={{ gap: 6, flex: 1, justifyContent: "flex-end", minWidth: 260 }}>
              <input
                className="inline-input"
                style={{ maxWidth: 180 }}
                placeholder="Alias term…"
                list="pub-index-terms"
                value={aliasInput}
                onChange={(e) => setAliasInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addSynonym();
                }}
              />
              <small>→</small>
              <input
                className="inline-input"
                style={{ maxWidth: 180 }}
                placeholder="Canonical term…"
                list="pub-index-terms"
                value={canonicalInput}
                onChange={(e) => setCanonicalInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addSynonym();
                }}
              />
              <button
                type="button"
                className="outline"
                disabled={
                  !aliasInput.trim() ||
                  !canonicalInput.trim() ||
                  aliasInput.trim() === canonicalInput.trim()
                }
                onClick={addSynonym}
              >
                <Plus /> Merge
              </button>
            </div>
          </div>
          <datalist id="pub-index-terms">
            {allCrossIndex.slice(0, 200).map(([term]) => (
              <option key={term} value={term} />
            ))}
          </datalist>
          {synonymEntries.length > 0 && (
            <div className="row wrap-chips" style={{ justifyContent: "flex-start" }}>
              {synonymEntries.map(([alias, canonical]) => (
                <button
                  key={alias}
                  type="button"
                  className="outline"
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  title={`Remove synonym: ${alias} → ${canonical}`}
                  onClick={() => removeSynonym(alias)}
                >
                  <span>
                    {alias} → {canonical}
                  </span>
                  <X />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="cross-index-grid">
          {crossIndex.slice(0, 120).map(([term, refs]) => {
            const volCount = new Set(refs.map((r) => r.vol)).size;
            return (
              <div key={term} className="index-entry">
                <div className="row" style={{ gap: 6 }}>
                  <strong>{term}</strong>
                  <small title={`${volCount} volume(s), ${refs.length} work(s)`}>
                    {volCount} {volCount === 1 ? "vol" : "vols"} · {refs.length}{" "}
                    {refs.length === 1 ? "work" : "works"}
                  </small>
                </div>
                <div className="row wrap-chips" style={{ justifyContent: "flex-start", marginTop: 4 }}>
                  {refs.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className="ghost-sm"
                      title={`Jump to Vol ${r.vol + 1}: ${r.title}`}
                      onClick={() => openDoc(r.id)}
                    >
                      Vol {r.vol + 1} · {r.title.length > 18 ? `${r.title.slice(0, 18)}…` : r.title}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
          {!crossIndex.length && <p className="empty">No matching index terms across volumes.</p>}
        </div>
      </section>
    </div>
  );
}

export function FocusJumpModal() {
  const { book, draft, jumpOpen, setJumpOpen, openDoc, setTarget, setRail } = useStudio();
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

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

  const activeIdx = results.length ? Math.min(selectedIdx, results.length - 1) : 0;

  useEffect(() => {
    if (!jumpOpen) return;
    const el = listRef.current?.children[activeIdx] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, jumpOpen]);

  const closeModal = () => {
    setJumpOpen(false);
    setSelectedIdx(0);
  };

  const selectItem = (item: (typeof results)[number]) => {
    openDoc(item.id);
    if (item.noteId) {
      setTarget({ owner: item.id, note: item.noteId, page: 0 });
      setRail("Design");
    }
    setJumpOpen(false);
    setQuery("");
    setSelectedIdx(0);
  };

  if (!jumpOpen) return null;

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="jump-modal" onClick={(e) => e.stopPropagation()}>
        <div className="jump-input">
          <Search />
          <input
            autoFocus
            placeholder="Jump to any work, heading, or note across all volumes…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                closeModal();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                if (results.length) setSelectedIdx((prev) => (prev + 1) % results.length);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (results.length) {
                  setSelectedIdx((prev) => (prev - 1 + results.length) % results.length);
                }
              } else if (e.key === "Enter" && results[activeIdx]) {
                e.preventDefault();
                selectItem(results[activeIdx]);
              }
            }}
          />
          <button type="button" className="ghost-sm" onClick={closeModal}>
            <X />
          </button>
        </div>
        <div className="jump-list" ref={listRef} role="listbox">
          {results.map((item, i) => {
            const active = i === activeIdx;
            return (
              <button
                key={`${item.kind}-${item.id}-${item.noteId || i}`}
                type="button"
                role="option"
                aria-selected={active}
                className={active ? "jump-item active" : "jump-item"}
                style={
                  active
                    ? { background: "#faf5ef", boxShadow: "inset 3px 0 0 var(--red)" }
                    : undefined
                }
                onMouseEnter={() => setSelectedIdx(i)}
                onClick={() => selectItem(item)}
              >
                <strong>{item.title}</strong>
                <small>{item.sub}</small>
              </button>
            );
          })}
          {!results.length && <p className="empty">No matching works or notes.</p>}
        </div>
      </div>
    </div>
  );
}
