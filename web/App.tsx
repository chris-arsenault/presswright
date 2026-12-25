import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Feather,
  FileText,
  FlaskConical,
  GitCompare,
  History,
  Images,
  Layers,
  Library,
  ListTree,
  LogOut,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Printer,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  StickyNote,
  Undo2,
} from "lucide-react";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "./style.css";

import { init, names, style } from "./engine";
import { spread } from "./volume";
import { computeEffectivePpi, type DiagnosticItem } from "./preflight";
import { api, getPublicationId, mediaUrl } from "./api";
import { config, connect, request, signIn, signOut } from "./session";
import { useStudio, type LeftTab, type ProofMode, type RailTab, type ViewMode } from "./store";
import { SpreadLeaf } from "./studio/CanvasStage";
import { ArtDeck, MediaImg } from "./studio/ArtDeck";
import { DesignInspector } from "./studio/DesignInspector";
import { StoryboardView } from "./studio/StoryboardView";
import { HistoryPanel, ReviewPanel } from "./studio/ReviewHistory";
import { LibraryView, ProductionView } from "./studio/ProductionLibrary";
import { FocusJumpModal, PublicationView } from "./studio/PublicationView";
import { SyncDrawer } from "./studio/SyncDrawer";
import { Scrubber, Segmented } from "./studio/Scrubber";

window.addEventListener("signin", () => signIn(), { once: true });

const worker = new Worker(new URL("./layout.worker.ts", import.meta.url), {
  type: "module",
});

function findLayerById(layers: any[] | undefined, id: string): any {
  for (const l of layers || []) {
    if (l.id === id) return l;
    const hit = findLayerById(l.children, id);
    if (hit) return hit;
  }
  return null;
}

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
    leftTab,
    proofMode,
    zoom,
    context,
    single,
    sandbox,
    leftOpen,
    rightOpen,
    syncOpen,
    docId,
    vol,
    pageIdx,
    search,
    collapsedGroups,
    auditionAsset,
    selectedSlot,
    target,
    layerPath,
    assetDimensions,
    savedView,
    setToast,
    setView,
    setRail,
    setLeftTab,
    setProofMode,
    setZoom,
    toggleContext,
    toggleSingle,
    toggleSandbox,
    toggleLeft,
    toggleRight,
    setJumpOpen,
    setSyncOpen,
    setSearch,
    toggleGroup,
    openDoc,
    jumpToDiagnostic,
    returnFromDiagnostic,
    setVol,
    setPageIdx,
    setCropMode,
    setPinDraft,
    setTarget,
    setLayerPath,
    undoLocal,
    redoLocal,
    discard,
    commit,
  } = useStudio();

  const [pages, setPages] = useState<any[]>([]);
  const [physical, setPhysical] = useState<any[]>([]);
  const [tiles, setTiles] = useState<any[]>([]);
  const [tileOffset, setTileOffset] = useState(0);
  const [inventory, setInventory] = useState<Record<string, any>>({});
  const [diagnostics, setDiagnostics] = useState<DiagnosticItem[]>([]);
  const [diagOpen, setDiagOpen] = useState(false);
  const [sandboxFit, setSandboxFit] = useState<{
    sandboxCount: number;
    actualCount: number;
    fits: boolean;
  } | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [composing, setComposing] = useState(false);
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
    setComposing(true);
    const onMessage = ({ data }: MessageEvent) => {
      if (data.key !== key) return;
      setComposing(false);
      if (data.error) {
        setToast(data.error);
        return;
      }
      setPages(data.pages || []);
      setPhysical(data.physical || []);
      setTiles(data.tiles || []);
      setInventory(data.inventory || {});
      setDiagnostics(data.diagnostics || []);
      setSandboxFit(data.sandboxFit || null);
      setTotalPages(data.total || 0);
    };
    worker.onmessage = onMessage;
    const msg: any = {
      key,
      s: composedState,
      vol,
      id: docId,
      context,
      sandbox,
      tiles: view === "Pages",
      offset: tileOffset,
      limit: 48,
      dimensions: assetDimensions,
    };
    if (sentBookRef.current !== book) {
      msg.book = book;
      sentBookRef.current = book;
    }
    worker.postMessage(msg);
  }, [book, composedState, vol, docId, context, sandbox, view, tileOffset, assetDimensions, setToast]);

  // Reset contact sheet offset when switching volume.
  useEffect(() => {
    setTileOffset(0);
  }, [vol]);

  // Auto-dismiss toast notifications.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(t);
  }, [toast, setToast]);

  const activePages = context && !sandbox ? physical : pages;
  const maxPageIdx = Math.max(0, activePages.length - 1);
  const clampedIdx = Math.min(pageIdx, maxPageIdx);
  const current = activePages[clampedIdx];

  // Studio keyboard shortcuts (Cmd/Ctrl+K, Cmd/Ctrl+S, Cmd/Ctrl+Z, Enter/Esc groups, G, [ / ]).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const inInput =
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setJumpOpen(true);
        return;
      }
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
        if (layerPath.length > 1) {
          const parentPath = layerPath.slice(0, -1);
          setLayerPath(parentPath);
          setTarget({ owner: target?.owner || docId, layer: parentPath.at(-1), page: target?.page || 0 });
          return;
        }
        setCropMode(false);
        setPinDraft(null);
        setLayerPath([]);
        setTarget(null);
        setJumpOpen(false);
        return;
      }
      if (inInput) return;
      if (e.key === "Enter" && target?.layer) {
        const owner = target.owner || docId;
        const found = findLayerById(draft?.design?.[owner]?.layers, target.layer);
        if (found?.children?.length) {
          e.preventDefault();
          const child = found.children[0];
          const nextPath = [...(layerPath.length ? layerPath : [target.layer]), child.id];
          setLayerPath(nextPath);
          setTarget({ owner, layer: child.id, page: target.page || 0 });
        }
        return;
      }
      if (e.key.toLowerCase() === "g") {
        setProofMode(proofMode === "Guides" ? "Clean" : "Guides");
      } else if (e.key === "[") {
        setPageIdx(Math.max(0, clampedIdx - 1));
      } else if (e.key === "]") {
        setPageIdx(Math.min(maxPageIdx, clampedIdx + 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    commit,
    undoLocal,
    redoLocal,
    setCropMode,
    setPinDraft,
    setTarget,
    setLayerPath,
    setJumpOpen,
    proofMode,
    setProofMode,
    clampedIdx,
    maxPageIdx,
    setPageIdx,
    target,
    layerPath,
    draft,
    docId,
  ]);

  if (!book || !draft) return null;

  const volumes: string[] = draft.volumes || book.volumes || [];
  const order: string[] = draft.orders[vol] || [];
  const doc = book.docs[docId];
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
  const unresolvedRec = (draft.reconciliation || []).filter((r: any) => !r.resolved).length;
  const stagedCount = Object.keys(draft.proposals || {}).length;

  // Compute live effective PPI of selected artwork (or first artwork on current page) for Status Strip.
  const activeImgOp = current?.ops?.find(
    (o: any) =>
      o.type === "image" &&
      o.slot !== "background" &&
      (target?.slot ? o.slot === target.slot : true),
  );
  const activeImgAsset = activeImgOp?.candidate || activeImgOp?.asset;
  const activeImgDims = activeImgAsset ? assetDimensions[activeImgAsset] : undefined;
  const activePpi =
    activeImgOp && activeImgDims
      ? computeEffectivePpi(
          activeImgOp,
          activeImgDims.width,
          activeImgDims.height,
          Number(style(doc || { id: "" }, draft).ppi || 300),
        )
      : null;

  const allAssets = Array.from(
    new Set<string>(
      Object.values(book.docs || {}).flatMap((d: any) => [
        ...(d.art || []),
        ...(d.slots || []).flatMap((sl: any) => [sl.asset, ...(sl.candidates || [])].filter(Boolean)),
      ]),
    ),
  );

  return (
    <>
      <header className="topbar">
        <a href="/" className="brand" title="All publications">
          <Feather />
          <span>Presswright</span>
        </a>

        <div className="crumb">
          <button className="ghost-sm crumb-pub" onClick={() => setView("Publication")} title="Publication overview">
            <strong>{book.title}</strong>
          </button>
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
              <button className="ghost-sm crumb-doc" onClick={() => setJumpOpen(true)} title="Jump to any work (Ctrl/Cmd+K)">
                {doc.title}
              </button>
            </>
          )}
          {branch && <em className="branch-pill">Branch</em>}
        </div>

        <nav>
          {(
            [
              ["Publication", <Library key="pub" />],
              ["Proof", <BookOpen key="p" />],
              ["Storyboard", <Layers key="s" />],
              ["Pages", <FileText key="g" />],
              ["Compare", <GitCompare key="c" />],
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
            className={syncOpen || unresolvedRec || stagedCount ? "outline" : ""}
            title="Source sync, reconciliation & copy-fit proposals"
            onClick={() => setSyncOpen(!syncOpen)}
          >
            <RefreshCw />
            <span>Sync{unresolvedRec + stagedCount > 0 ? ` (${unresolvedRec + stagedCount})` : ""}</span>
          </button>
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
        {leftOpen && view !== "Publication" && (
          <aside className="left">
            <div className="left-tabs">
              {(
                [
                  ["Works", <Layers key="w" />],
                  ["Outline", <ListTree key="o" />],
                  ["Notes", <StickyNote key="n" />],
                  ["Assets", <Images key="a" />],
                ] as Array<[LeftTab, React.ReactNode]>
              ).map(([tab, icon]) => (
                <button
                  key={tab}
                  className={leftTab === tab ? "active" : ""}
                  title={tab}
                  onClick={() => setLeftTab(tab)}
                >
                  {icon}
                  <span>{tab}</span>
                </button>
              ))}
            </div>

            {leftTab === "Works" && (
              <>
                <div className="pad">
                  <div className="search">
                    <Search />
                    <input
                      placeholder="Filter works… (⌘K all)"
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
                            const reviewState = draft.design?.[d.id]?.review || "Draft";
                            const reqArt = (d.slots || []).filter((sl: any) => sl.required !== false).length;
                            const totalNotes = (d.notes || []).length;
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
                                    <b className={`rev-tag rev-${reviewState.toLowerCase()}`}>{reviewState[0]}</b>{" "}
                                    {stats ? `${stats.images}/${reqArt || stats.images} art · ${stats.notes}/${totalNotes} notes` : d.kind}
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
              </>
            )}

            {leftTab === "Outline" && doc && (
              <div className="scroll pad outline-list">
                <small className="section-head">Passages ({(doc.parts || []).length})</small>
                {(doc.parts || []).map((pt: any, i: number) => (
                  <button
                    key={pt.id}
                    className={target?.part === pt.id ? "outline-item active" : "outline-item"}
                    onClick={() => {
                      const pgIdx = pages.findIndex((p) =>
                        p.ops.some((o: any) => o.part === pt.id && o.owner === docId),
                      );
                      if (pgIdx >= 0) setPageIdx(pgIdx);
                      setTarget({ owner: docId, part: pt.id, page: Math.max(0, pgIdx) });
                      setRail("Design");
                    }}
                  >
                    <small>¶{i + 1}</small>
                    <span>{pt.body.slice(0, 44)}</span>
                  </button>
                ))}
                {(doc.slots || []).length > 0 && (
                  <>
                    <small className="section-head">Artwork Slots ({doc.slots.length})</small>
                    {doc.slots.map((sl: any, i: number) => {
                      const slotKey = i === 0 && sl.role !== "inline" ? "lead" : sl.id;
                      return (
                        <button
                          key={sl.id}
                          className={target?.slot === slotKey ? "outline-item active" : "outline-item"}
                          onClick={() => {
                            setTarget({ owner: docId, slot: slotKey, page: 0 });
                            setRail("Art");
                          }}
                        >
                          <small>{slotKey}</small>
                          <span>{sl.caption || sl.asset || "Unassigned"}</span>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            )}

            {leftTab === "Notes" && doc && (
              <div className="scroll pad outline-list">
                <small className="section-head">Historian Notes ({(doc.notes || []).length})</small>
                {(doc.notes || []).map((n: any) => {
                  const placedPage = pages.findIndex((p) =>
                    p.ops.some((o: any) => o.note === n.id && o.owner === docId),
                  );
                  const mode = draft.design?.[docId]?.notes?.[n.id]?.mode || "auto";
                  return (
                    <button
                      key={n.id}
                      className={target?.note === n.id ? "outline-item active" : "outline-item"}
                      onClick={() => {
                        if (placedPage >= 0) setPageIdx(placedPage);
                        setTarget({ owner: docId, note: n.id, page: Math.max(0, placedPage) });
                        setRail("Design");
                      }}
                    >
                      <small>
                        {mode} {placedPage >= 0 ? `· p.${pages[placedPage]?.folio}` : "· unplaced"}
                      </small>
                      <span>{n.text.slice(0, 56)}</span>
                    </button>
                  );
                })}
                {!(doc.notes || []).length && <p className="empty">No historian notes in this work.</p>}
              </div>
            )}

            {leftTab === "Assets" && (
              <div className="scroll pad assets-grid">
                {allAssets.map((a) => (
                  <button
                    key={a}
                    className="asset-thumb"
                    title={a}
                    onClick={() => {
                      setRail("Art");
                      setToast(`Asset ${a} — select in Art Deck`);
                    }}
                  >
                    <MediaImg src={mediaUrl(a)} />
                    <small>{a.slice(0, 14)}</small>
                  </button>
                ))}
                {!allAssets.length && <p className="empty">No assets referenced yet.</p>}
              </div>
            )}

            <button className="inbox" onClick={() => setRail("Review")}>
              <MessageSquare />
              <span>Review queue</span>
              <em>{openThreads}</em>
            </button>
          </aside>
        )}

        <section className="main">
          {savedView && (
            <div className="return-banner">
              <span>Inspecting diagnostic target</span>
              <button className="primary" onClick={returnFromDiagnostic}>
                <ArrowLeft /> Return to prior view (p.{savedView.pageIdx + 1}, {savedView.zoom}%)
              </button>
            </div>
          )}

          {view === "Publication" && <PublicationView />}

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
                    { value: "Bleed", label: "Bleed" },
                    { value: "Grayscale", label: "Gray" },
                    { value: "Reading", label: "Read" },
                  ]}
                />
                <button
                  className={context && !sandbox ? "active" : ""}
                  title="Switch between isolated work and continuous book"
                  onClick={() => toggleContext(current?.folio)}
                >
                  <Layers /> {context && !sandbox ? "Book" : "Work"}
                </button>
                <button
                  className={sandbox ? "active" : ""}
                  title="Unconstrained sandbox with fit check"
                  onClick={toggleSandbox}
                >
                  <FlaskConical /> Sandbox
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
                    disabled={clampedIdx >= maxPageIdx}
                    onClick={() => setPageIdx(Math.min(maxPageIdx, clampedIdx + 1))}
                  >
                    <ChevronRight />
                  </button>
                </div>
                <button title="Toggle inspector" onClick={toggleRight}>
                  <PanelRight />
                </button>
              </div>

              {sandbox && sandboxFit && (
                <div className={`sandbox-bar ${sandboxFit.fits ? "ok" : "warn"}`}>
                  <strong>Unconstrained Sandbox</strong>
                  <span>
                    Sandbox: {sandboxFit.sandboxCount} pp · Constrained slot: {sandboxFit.actualCount} pp ·{" "}
                    {sandboxFit.fits ? "Fits within slot" : "Exceeds current page budget"}
                  </span>
                  <button className="outline" onClick={toggleSandbox}>
                    Exit sandbox
                  </button>
                </div>
              )}

              <div className="desk">
                <div
                  className={`spread ${visibleLeaves.length === 1 ? "single" : ""}`}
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
            <StoryboardView
              inventory={inventory}
              tiles={tiles}
              totalPages={totalPages}
              tileOffset={tileOffset}
              onTileOffset={setTileOffset}
            />
          )}

          {view === "Compare" && (
            <div className="production scroll">
              <small>Arrangement &amp; Branch Comparison</small>
              <h1>Compare Branches</h1>
              <HistoryPanel compareExpanded />
            </div>
          )}

          {view === "Production" && <ProductionView />}

          {/* Persistent Status Strip */}
          <footer className="status-strip">
            <span>
              p. {current?.folio || 1} ({(current?.folio || 1) % 2 === 1 ? "Recto" : "Verso"}) / {totalPages || 1}
            </span>
            <span>
              Source {String(book.sha || "").slice(0, 8)}
              {unresolvedRec > 0 ? ` · ${unresolvedRec} reconcile` : " · synced"}
            </span>
            <span>{composing ? "Composing…" : "Ready"}</span>
            {activePpi && (
              <span className={activePpi.ok ? "ppi-ok" : "ppi-warn"}>
                PPI {activePpi.ppiX}×{activePpi.ppiY} (min {activePpi.threshold})
              </span>
            )}
            <button
              className={`status-diag ${diagnostics.length ? "has-issues" : ""}`}
              onClick={() => setDiagOpen(!diagOpen)}
            >
              <AlertTriangle /> {diagnostics.length} issues
            </button>
          </footer>

          {diagOpen && (
            <div className="diag-drawer">
              <div className="row">
                <strong>Volume Diagnostics ({diagnostics.length})</strong>
                <button className="ghost-sm" onClick={() => setDiagOpen(false)}>
                  ×
                </button>
              </div>
              <div className="scroll diag-list">
                {diagnostics.map((d, i) => (
                  <button
                    key={i}
                    className={`diag-row ${d.severity}`}
                    onClick={() => {
                      jumpToDiagnostic(d.id, d.pageIndex ?? 0, d.target ?? null);
                      setDiagOpen(false);
                    }}
                  >
                    <strong>
                      {d.id ? book.docs?.[d.id]?.title || d.id : `Page ${d.folio || ""}`}
                      {d.folio ? ` · p.${d.folio}` : ""}
                    </strong>
                    <small>{d.issues.join(" · ")}</small>
                  </button>
                ))}
                {!diagnostics.length && <p className="empty">No preflight issues in this volume.</p>}
              </div>
            </div>
          )}
        </section>

        {rightOpen && view !== "Production" && view !== "Publication" && (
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

      <FocusJumpModal />
      <SyncDrawer />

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
