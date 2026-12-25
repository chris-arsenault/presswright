import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Feather,
  FileText,
  History,
  Images,
  Layers,
  LogOut,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Printer,
  Redo2,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Undo2,
} from "lucide-react";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "./style.css";

import { init, names } from "./engine";
import { spread } from "./volume";
import { api, getPublicationId, mediaUrl } from "./api";
import { config, connect, request, signIn, signOut } from "./session";
import { useStudio, type ProofMode, type RailTab, type ViewMode } from "./store";
import { SpreadLeaf } from "./studio/CanvasStage";
import { ArtDeck, MediaImg } from "./studio/ArtDeck";
import { DesignInspector } from "./studio/DesignInspector";
import { StoryboardView } from "./studio/StoryboardView";
import { HistoryPanel, ReviewPanel } from "./studio/ReviewHistory";
import { LibraryView, ProductionView } from "./studio/ProductionLibrary";
import { Scrubber, Segmented } from "./studio/Scrubber";

window.addEventListener("signin", () => signIn(), { once: true });

const worker = new Worker(new URL("./layout.worker.ts", import.meta.url), {
  type: "module",
});

function StudioApp() {
  const {
    book,
    draft,
    branch,
    dirty,
    saving,
    toast,
    localUndo,
    localRedo,
    view,
    rail,
    proofMode,
    zoom,
    context,
    single,
    leftOpen,
    rightOpen,
    docId,
    vol,
    pageIdx,
    search,
    collapsedGroups,
    auditionAsset,
    selectedSlot,
    setToast,
    setView,
    setRail,
    setProofMode,
    setZoom,
    toggleContext,
    toggleSingle,
    toggleLeft,
    toggleRight,
    setSearch,
    toggleGroup,
    openDoc,
    setVol,
    setPageIdx,
    setCropMode,
    setPinDraft,
    setTarget,
    undoLocal,
    redoLocal,
    discard,
    commit,
  } = useStudio();

  const [pages, setPages] = useState<any[]>([]);
  const [physical, setPhysical] = useState<any[]>([]);
  const [tiles, setTiles] = useState<any[]>([]);
  const [inventory, setInventory] = useState<Record<string, any>>({});
  const [totalPages, setTotalPages] = useState(0);
  const sentBookRef = useRef<any>(null);
  const seqRef = useRef(0);

  // Build ephemeral audition overlay without mutating draft or touching DB.
  const composedState = useMemo(() => {
    if (!draft || !auditionAsset || !docId) return draft;
    const local = draft.design?.[docId] || {};
    const override =
      selectedSlot === "lead"
        ? { image: auditionAsset }
        : { images: { ...local.images, [selectedSlot]: auditionAsset } };
    return {
      ...draft,
      design: {
        ...draft.design,
        [docId]: { ...local, ...override },
      },
    };
  }, [draft, auditionAsset, selectedSlot, docId]);

  // Recompose locally in Web Worker on every draft change — zero network traffic.
  useEffect(() => {
    if (!book || !composedState || !docId) return;
    const key = ++seqRef.current;
    const onMessage = ({ data }: MessageEvent) => {
      if (data.key !== key) return;
      if (data.error) {
        setToast(data.error);
        return;
      }
      setPages(data.pages || []);
      setPhysical(data.physical || []);
      setTiles(data.tiles || []);
      setInventory(data.inventory || {});
      setTotalPages(data.total || 0);
    };
    worker.onmessage = onMessage;
    const msg: any = {
      key,
      s: composedState,
      vol,
      id: docId,
      context,
      tiles: view === "Pages",
      offset: 0,
    };
    if (sentBookRef.current !== book) {
      msg.book = book;
      sentBookRef.current = book;
    }
    worker.postMessage(msg);
  }, [book, composedState, vol, docId, context, view, setToast]);

  // Auto-dismiss toast notifications.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(t);
  }, [toast, setToast]);

  // Studio keyboard shortcuts (Cmd/Ctrl+S, Cmd/Ctrl+Z, Esc, G, [ / ]).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const inInput =
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        commit();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !inInput) {
        e.preventDefault();
        if (e.shiftKey) redoLocal();
        else undoLocal();
        return;
      }
      if (e.key === "Escape") {
        setCropMode(false);
        setPinDraft(null);
        setTarget(null);
        return;
      }
      if (inInput) return;
      if (e.key.toLowerCase() === "g") {
        setProofMode(proofMode === "Guides" ? "Clean" : "Guides");
      } else if (e.key === "[") {
        setPageIdx(Math.max(0, pageIdx - 1));
      } else if (e.key === "]") {
        setPageIdx(pageIdx + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commit, undoLocal, redoLocal, setCropMode, setPinDraft, setTarget, proofMode, setProofMode, pageIdx, setPageIdx]);

  if (!book || !draft) return null;

  const volumes: string[] = draft.volumes || book.volumes || [];
  const order: string[] = draft.orders[vol] || [];
  const doc = book.docs[docId];
  const activePages = context ? physical : pages;
  const clampedIdx = Math.min(pageIdx, Math.max(0, activePages.length - 1));
  const current = activePages[clampedIdx];
  const visibleLeaves = current ? (single ? [current] : spread(activePages, current)) : [];

  const filteredDocs = order
    .map((k) => book.docs[k])
    .filter(
      (d) =>
        d &&
        [d.title, d.kind, d.group].join(" ").toLowerCase().includes(search.toLowerCase()),
    );

  const grouped = new Map<string, any[]>();
  for (const d of filteredDocs) {
    const g = d.group || "Works";
    if (!grouped.has(g)) grouped.set(g, []);
    grouped.get(g)!.push(d);
  }

  const openThreads = (draft.threads || []).filter(
    (t: any) => t.status === "open" || t.status === "ready",
  ).length;

  return (
    <>
      <header className="topbar">
        <a href="/" className="brand" title="All publications">
          <Feather />
          <span>Presswright</span>
        </a>

        <div className="crumb">
          <strong>{book.title}</strong>
          <span>/</span>
          <select value={vol} onChange={(e) => setVol(Number(e.target.value))} aria-label="Volume">
            {volumes.map((name, i) => (
              <option key={i} value={i}>
                {name}
              </option>
            ))}
          </select>
          {doc && (
            <>
              <span>/</span>
              <span className="crumb-doc">{doc.title}</span>
            </>
          )}
          {branch && <em className="branch-pill">Branch</em>}
        </div>

        <nav>
          {(
            [
              ["Proof", <BookOpen key="p" />],
              ["Storyboard", <Layers key="s" />],
              ["Pages", <FileText key="g" />],
              ["Production", <Printer key="r" />],
            ] as Array<[ViewMode, React.ReactNode]>
          ).map(([v, icon]) => (
            <button key={v} className={view === v ? "active" : ""} onClick={() => setView(v)}>
              {icon}
              <span>{v}</span>
            </button>
          ))}
        </nav>

        <div className="commit-bar">
          <button
            title="Undo local edit (Ctrl/Cmd+Z)"
            disabled={!localUndo.length}
            onClick={undoLocal}
          >
            <Undo2 />
          </button>
          <button
            title="Redo local edit (Ctrl/Cmd+Shift+Z)"
            disabled={!localRedo.length}
            onClick={redoLocal}
          >
            <Redo2 />
          </button>
          {dirty ? (
            <>
              <button className="outline" disabled={saving} onClick={discard} title="Discard local edits">
                <RotateCcw /> Discard
              </button>
              <button className="primary" disabled={saving} onClick={() => commit()}>
                <Save /> {saving ? "Saving…" : "Save"}
              </button>
            </>
          ) : (
            <span className="save">
              <Check /> r{draft.revision}
            </span>
          )}
          {config && (
            <button title="Sign out" onClick={() => signOut()}>
              <LogOut />
            </button>
          )}
        </div>
      </header>

      <main>
        {leftOpen && (
          <aside className="left">
            <div className="pad">
              <div className="search">
                <Search />
                <input
                  placeholder="Filter works…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="scroll tree">
              {[...grouped.entries()].map(([group, docs]) => {
                const isClosed = collapsedGroups.includes(group);
                return (
                  <div key={group}>
                    <button className="group-head" onClick={() => toggleGroup(group)}>
                      <h5>{group}</h5>
                      <small>{docs.length}</small>
                    </button>
                    {!isClosed &&
                      docs.map((d) => {
                        const opener =
                          draft.design?.[d.id]?.image || d.slots?.[0]?.asset || d.art?.[0];
                        const stats = inventory[d.id];
                        return (
                          <button
                            key={d.id}
                            id={d.id === docId ? "selected" : undefined}
                            onClick={() => openDoc(d.id)}
                          >
                            {opener && <MediaImg src={mediaUrl(opener)} />}
                            <div>
                              <span>{d.title}</span>
                              <small>
                                {d.kind}
                                {stats ? ` · ${stats.images} art · ${stats.notes} notes` : ""}
                              </small>
                            </div>
                            {stats?.issues ? <i title={`${stats.issues} findings`} /> : null}
                          </button>
                        );
                      })}
                  </div>
                );
              })}
            </div>
            <button className="inbox" onClick={() => setRail("Review")}>
              <MessageSquare />
              <span>Review queue</span>
              <em>{openThreads}</em>
            </button>
          </aside>
        )}

        <section className="main">
          {view === "Proof" && (
            <>
              <div className="tools">
                <button title="Toggle navigator" onClick={toggleLeft}>
                  <PanelLeft />
                </button>
                <Segmented<ProofMode>
                  value={proofMode}
                  onChange={setProofMode}
                  options={[
                    { value: "Clean", label: "Clean" },
                    { value: "Guides", label: "Guides" },
                    { value: "Binding", label: "Binding" },
                    { value: "Grayscale", label: "Gray" },
                    { value: "Reading", label: "Read" },
                  ]}
                />
                <button
                  className={context ? "active" : ""}
                  title="Switch between isolated work and continuous book"
                  onClick={toggleContext}
                >
                  <Layers /> {context ? "Book" : "Work"}
                </button>
                <button
                  className={!single ? "active" : ""}
                  title="Single page or facing spread"
                  onClick={toggleSingle}
                >
                  <Columns2 />
                </button>
                <div className="zoom-wrap">
                  <Scrubber
                    label="Zoom"
                    value={zoom}
                    min={50}
                    max={200}
                    step={5}
                    unit="%"
                    onChange={setZoom}
                  />
                </div>
                <div className="pager">
                  <button
                    disabled={clampedIdx <= 0}
                    onClick={() => setPageIdx(Math.max(0, clampedIdx - 1))}
                  >
                    <ChevronLeft />
                  </button>
                  <small>
                    p. {current?.folio || 1} / {totalPages || 1}
                  </small>
                  <button
                    disabled={clampedIdx >= activePages.length - 1}
                    onClick={() => setPageIdx(Math.min(activePages.length - 1, clampedIdx + 1))}
                  >
                    <ChevronRight />
                  </button>
                </div>
                <button title="Toggle inspector" onClick={toggleRight}>
                  <PanelRight />
                </button>
              </div>

              <div className="desk">
                <div
                  className="spread"
                  style={{
                    width: `${Math.round((visibleLeaves.length === 1 ? 46 : 86) * (zoom / 100))}%`,
                    maxWidth: `${visibleLeaves.length * 640 * (zoom / 100)}px`,
                  }}
                >
                  {visibleLeaves.map((p: any, i: number) => (
                    <SpreadLeaf key={`${p.folio}-${p.id}-${i}`} page={p} />
                  ))}
                </div>
              </div>
            </>
          )}

          {(view === "Storyboard" || view === "Pages") && (
            <StoryboardView inventory={inventory} tiles={tiles} />
          )}

          {view === "Production" && <ProductionView />}
        </section>

        {rightOpen && view !== "Production" && (
          <aside className="right">
            <div className="tabs">
              {(
                [
                  ["Design", <SlidersHorizontal key="d" />],
                  ["Art", <Images key="a" />],
                  ["Review", <MessageSquare key="r" />],
                  ["History", <History key="h" />],
                ] as Array<[RailTab, React.ReactNode]>
              ).map(([tabName, icon]) => (
                <button
                  key={tabName}
                  className={rail === tabName ? "active" : ""}
                  onClick={() => setRail(tabName)}
                >
                  {icon}
                  <span>{tabName}</span>
                </button>
              ))}
            </div>
            <div className="scroll pad">
              {rail === "Design" && <DesignInspector />}
              {rail === "Art" && <ArtDeck activePage={current} />}
              {rail === "Review" && <ReviewPanel />}
              {rail === "History" && <HistoryPanel />}
            </div>
          </aside>
        )}
      </main>

      {toast && <div className="toast">{toast}</div>}
    </>
  );
}

const root = createRoot(document.getElementById("root")!);
const publication = getPublicationId();

connect()
  .then(async (ready) => {
    if (!ready) {
      await signIn();
      return;
    }
    if (!publication) {
      root.render(<LibraryView />);
      return;
    }
    const { book, state } = await api("open_publication");
    document.title = `${book.title} · Presswright`;
    const fontUrls = [
      ...names.map((n) => "/" + n),
      ...[...(book.fonts || []), ...(state.fonts || [])].map((n: string) => mediaUrl(n, "font")),
    ];
    const bytes = await Promise.all(
      fontUrls.map(async (u) => {
        const res = await (u.startsWith("/media/") ? request(u) : fetch(u));
        if (!res.ok) throw Error(`Missing font ${u}`);
        return res.arrayBuffer();
      }),
    );
    init(bytes);
    worker.postMessage({ fonts: bytes });
    useStudio.getState().init(book, state);
    root.render(<StudioApp />);
  })
  .catch((err) => {
    root.render(
      <div className="shelf">
        <a href="/">All publications</a>
        <p>{String(err)}</p>
        {config && <button onClick={() => signIn()}>Sign in</button>}
      </div>,
    );
  });
