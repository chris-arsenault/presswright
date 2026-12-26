import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  FileType,
  FlaskConical,
  GitCompare,
  History,
  Images,
  Layers,
  LayoutTemplate,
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
import { api, getPublicationId, mediaUrl, send } from "./api";
import { config, connect, fetchMedia, signIn, signOut } from "./session";
import { useStudio, type LeftTab, type ProofMode, type RailTab, type ViewMode } from "./store";
import { SpreadLeaf } from "./studio/CanvasStage";
import { ArtDeck, MediaImg } from "./studio/ArtDeck";
import { DesignInspector } from "./studio/DesignInspector";
import { StoryboardView } from "./studio/StoryboardView";
import { HistoryPanel, ReviewPanel } from "./studio/ReviewHistory";
import { LibraryView, ProductionView } from "./studio/ProductionLibrary";
import { FocusJumpModal, PublicationView } from "./studio/PublicationView";
import { TemplatesStudio } from "./studio/TemplatesStudio";
import { SyncDrawer } from "./studio/SyncDrawer";
import { Scrubber, Segmented } from "./studio/Scrubber";

window.addEventListener("signin", () => signIn(), { once: true });

const worker = new Worker(new URL("./layout.worker.ts", import.meta.url), {
  type: "module",
});

function collectCustomFonts(book: any, state: any): string[] {
  return Array.from(new Set<string>([...(book?.fonts || []), ...(state?.fonts || [])]));
}

async function loadStudioFonts(book: any, state: any): Promise<string[]> {
  const customFonts = collectCustomFonts(book, state);
  const fontUrls = [
    ...names.map((n) => "/" + n),
    ...customFonts.map((n) => mediaUrl(n, "font")),
  ];
  const bytes = await Promise.all(
    fontUrls.map(async (u) => {
      if (u.startsWith("/media/")) {
        const blob = await fetchMedia(u);
        return blob.arrayBuffer();
      }
      const res = await fetch(u);
      if (!res.ok) throw Error(`Missing font ${u}`);
      return res.arrayBuffer();
    }),
  );
  init(bytes);
  worker.postMessage({ fonts: bytes });
  return customFonts;
}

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
    committed,
    draft,
    branch,
    dirty,
    saving,
    autosave,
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
    fontReloadTick,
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
    toggleAutosave,
    setView,
    setRail,
    setLeftTab,
    setProofMode,
    setZoom,
    toggleContext,
    toggleSingle,
    toggleSandbox,
    applySandbox,
    discardSandbox,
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
    setAuditionAsset,
    setCropMode,
    setPinDraft,
    setTarget,
    setLayerPath,
    patchDoc,
    syncFromServer,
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
  const [fontsReadyTick, setFontsReadyTick] = useState(0);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [uploadedAssets, setUploadedAssets] = useState<
    Array<{ id: string; variant: string; mime?: string }>
  >([]);
  const [assetsLoading, setAssetsLoading] = useState(false);
  const sentBookRef = useRef<any>(null);
  const loadedFontsKeyRef = useRef<string | null>(null);
  const seqRef = useRef(0);

  // Hot-reload deduplicated custom fonts when uploaded/registered or synced from server.
  const customFontsKey = useMemo(
    () => JSON.stringify(collectCustomFonts(book, draft)),
    [book, draft],
  );
  const draftFontsCount = draft?.fonts?.length || 0;

  useEffect(() => {
    if (!book || !draft) return;
    const sig = `${fontReloadTick}:${draftFontsCount}:${customFontsKey}`;
    if (loadedFontsKeyRef.current === null) {
      loadedFontsKeyRef.current = sig;
      return;
    }
    if (loadedFontsKeyRef.current === sig) return;
    loadedFontsKeyRef.current = sig;
    let cancelled = false;
    loadStudioFonts(book, draft)
      .then(() => {
        if (!cancelled) setFontsReadyTick((n) => n + 1);
      })
      .catch((err: any) => {
        if (!cancelled) setToast(err.message || String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [book, draft, fontReloadTick, draftFontsCount, customFontsKey, setToast]);

  // Fetch uploaded asset inventory once when the Assets tab opens or a new font/asset is uploaded.
  useEffect(() => {
    if (leftTab !== "Assets" || !book) return;
    let cancelled = false;
    setAssetsLoading(true);
    send("list_assets")
      .then((rows) => {
        if (!cancelled && Array.isArray(rows)) setUploadedAssets(rows);
      })
      .catch((err: any) => {
        if (!cancelled) setToast(err.message || String(err));
      })
      .finally(() => {
        if (!cancelled) setAssetsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [leftTab, book, fontReloadTick, setToast]);

  // Debounced local-first autosave: coalesce rapid scrubbing/edits into 1 atomic save.
  useEffect(() => {
    if (!autosave || !dirty || saving || sandbox) return;
    const timer = window.setTimeout(() => {
      void commit(undefined, true);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [autosave, dirty, saving, sandbox, draft, commit]);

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

  const dimensionsRef = useRef(assetDimensions);
  dimensionsRef.current = assetDimensions;
  const fullTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  // Register worker message handler once so fast (<2ms) and full-book passes coexist cleanly.
  useEffect(() => {
    worker.onmessage = ({ data }: MessageEvent) => {
      if (data.error) {
        if (data.key === seqRef.current) {
          setComposing(false);
          setToast(data.error);
        }
        return;
      }
      if (data.fast) {
        if (data.key === seqRef.current) {
          setPages(data.pages || []);
          setComposing(false);
        }
        return;
      }
      if (data.key < seqRef.current) return;
      setComposing(false);
      setPages(data.pages || []);
      setPhysical(data.physical || []);
      setTiles(data.tiles || []);
      setInventory(data.inventory || {});
      setDiagnostics(data.diagnostics || []);
      setSandboxFit(data.sandboxFit || null);
      setTotalPages(data.total || 0);
    };
  }, [setToast]);

  const dispatchWorker = useCallback(
    (fast: boolean) => {
      if (!book || !composedState || !docId) return;
      const key = ++seqRef.current;
      if (!fast) setComposing(true);
      const msg: any = {
        key,
        fast,
        s: composedState,
        vol,
        id: docId,
        context,
        sandbox,
        includeFacing: !single,
        tiles: view === "Pages",
        offset: tileOffset,
        limit: 48,
        dimensions: dimensionsRef.current,
      };
      if (sentBookRef.current !== book) {
        msg.book = book;
        sentBookRef.current = book;
      }
      worker.postMessage(msg);
    },
    [book, composedState, vol, docId, context, sandbox, single, view, tileOffset],
  );

  // Two-tier local composition:
  // 1) Immediate rAF-coalesced single-work pass (<2ms) in Proof mode for 60 FPS scrubbing.
  // 2) Debounced full-book pass for exact folios, cross-volume inventory, and preflight diagnostics.
  useEffect(() => {
    if (!book || !composedState || !docId) return;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    if (fullTimerRef.current !== null) window.clearTimeout(fullTimerRef.current);

    const canFast = !context && !sandbox && view === "Proof" && sentBookRef.current === book;
    if (canFast) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        dispatchWorker(true);
      });
      fullTimerRef.current = window.setTimeout(() => {
        fullTimerRef.current = null;
        dispatchWorker(false);
      }, 320);
    } else {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        dispatchWorker(false);
      });
    }
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (fullTimerRef.current !== null) window.clearTimeout(fullTimerRef.current);
    };
  }, [book, composedState, vol, docId, context, sandbox, single, view, tileOffset, fontsReadyTick, dispatchWorker]);

  // Refresh preflight PPI diagnostics lazily ONLY when newly decoded image dimensions arrive.
  const lastDimsRef = useRef(assetDimensions);
  useEffect(() => {
    if (lastDimsRef.current === assetDimensions) return;
    lastDimsRef.current = assetDimensions;
    if (!book || !composedState || !docId) return;
    const timer = window.setTimeout(() => {
      dispatchWorker(false);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [assetDimensions, book, composedState, docId, dispatchWorker]);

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
  const leadingOffset =
    !context &&
    !sandbox &&
    activePages.length > 1 &&
    (activePages[0]?.facingNeighbor ||
      (activePages[0]?.owners?.[docId] === undefined &&
        activePages[1]?.owners?.[docId] !== undefined))
      ? 1
      : 0;
  const activeIdx = useMemo(() => {
    if (!activePages.length) return 0;
    if (!context && !sandbox) {
      const exact = activePages.findIndex((p) => p.owners?.[docId] === pageIdx);
      if (exact >= 0) return exact;
      return Math.min(maxPageIdx, Math.max(leadingOffset, pageIdx + leadingOffset));
    }
    return Math.min(maxPageIdx, Math.max(0, pageIdx));
  }, [activePages, context, sandbox, docId, pageIdx, maxPageIdx, leadingOffset]);
  const current = activePages[activeIdx];
  const visibleLeaves = current ? (single ? [current] : spread(activePages, current)) : [];
  const pageStep = !single && visibleLeaves.length > 1 ? 2 : 1;
  const firstVisibleIdx = visibleLeaves.length ? activePages.indexOf(visibleLeaves[0]) : activeIdx;
  const lastVisibleIdx = visibleLeaves.length
    ? activePages.indexOf(visibleLeaves[visibleLeaves.length - 1])
    : activeIdx;
  const canPrev = (firstVisibleIdx >= 0 ? firstVisibleIdx : activeIdx) > leadingOffset;
  const canNext = (lastVisibleIdx >= 0 ? lastVisibleIdx : activeIdx) < maxPageIdx;

  const toStorePageIdx = useCallback(
    (idx: number) => {
      if (!context && !sandbox) {
        const p = activePages[idx];
        if (typeof p?.owners?.[docId] === "number") return p.owners[docId];
        return Math.max(0, idx - leadingOffset);
      }
      return Math.max(0, idx);
    },
    [context, sandbox, activePages, docId, leadingOffset],
  );

  const goPrevPage = useCallback(() => {
    if (!canPrev) return;
    const prevIdx = Math.max(
      leadingOffset,
      (firstVisibleIdx >= 0 ? firstVisibleIdx : activeIdx) - 1,
    );
    setPageIdx(toStorePageIdx(prevIdx));
  }, [canPrev, leadingOffset, firstVisibleIdx, activeIdx, setPageIdx, toStorePageIdx]);

  const goNextPage = useCallback(() => {
    if (!canNext) return;
    const nextIdx = Math.min(
      maxPageIdx,
      (lastVisibleIdx >= 0 ? lastVisibleIdx : activeIdx) + 1,
    );
    setPageIdx(toStorePageIdx(nextIdx));
  }, [canNext, maxPageIdx, lastVisibleIdx, activeIdx, setPageIdx, toStorePageIdx]);

  const canServerUndo =
    !localUndo.length && !dirty && !branch && !sandbox && Boolean(draft?.undo?.length);
  const canServerRedo =
    !localRedo.length && !dirty && !branch && !sandbox && Boolean(draft?.redo?.length);

  const handleUndo = useCallback(async () => {
    if (localUndo.length) {
      undoLocal();
      return;
    }
    if (!dirty && !branch && !sandbox && draft?.undo?.length && committed && !historyBusy && !saving) {
      setHistoryBusy(true);
      try {
        await send("undo_layout", { expected: committed.revision });
        const fresh = await send("state");
        syncFromServer(fresh);
        setToast(`Undid saved commit · r${fresh.revision}`);
      } catch (err: any) {
        setToast(err.message || String(err));
      } finally {
        setHistoryBusy(false);
      }
    }
  }, [
    localUndo.length,
    undoLocal,
    dirty,
    branch,
    sandbox,
    draft?.undo?.length,
    committed,
    historyBusy,
    saving,
    syncFromServer,
    setToast,
  ]);

  const handleRedo = useCallback(async () => {
    if (localRedo.length) {
      redoLocal();
      return;
    }
    if (!dirty && !branch && !sandbox && draft?.redo?.length && committed && !historyBusy && !saving) {
      setHistoryBusy(true);
      try {
        await send("redo_layout", { expected: committed.revision });
        const fresh = await send("state");
        syncFromServer(fresh);
        setToast(`Redid saved commit · r${fresh.revision}`);
      } catch (err: any) {
        setToast(err.message || String(err));
      } finally {
        setHistoryBusy(false);
      }
    }
  }, [
    localRedo.length,
    redoLocal,
    dirty,
    branch,
    sandbox,
    draft?.redo?.length,
    committed,
    historyBusy,
    saving,
    syncFromServer,
    setToast,
  ]);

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
        if (e.shiftKey) void handleRedo();
        else void handleUndo();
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
        const ownerDoc = book?.docs?.[owner];
        const found =
          findLayerById(draft?.design?.[owner]?.layers, target.layer) ||
          (ownerDoc ? findLayerById(style(ownerDoc, draft)?.layers, target.layer) : null);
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
        goPrevPage();
      } else if (e.key === "]") {
        goNextPage();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    commit,
    handleUndo,
    handleRedo,
    setCropMode,
    setPinDraft,
    setTarget,
    setLayerPath,
    setJumpOpen,
    proofMode,
    setProofMode,
    goPrevPage,
    goNextPage,
    target,
    layerPath,
    book,
    draft,
    docId,
  ]);

  const changedSourceByDoc = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const r of draft?.reconciliation || []) {
      if (!r || r.resolved || !r.id) continue;
      const list = map.get(r.id) || [];
      list.push(r.reason || r.message || "Source changed");
      map.set(r.id, list);
    }
    return map;
  }, [draft?.reconciliation]);

  const assetCatalog = useMemo(() => {
    const byId = new Map<string, { id: string; variants: string[]; isFont: boolean }>();
    const addVariant = (id: string, variant: string) => {
      if (!id) return;
      const existing = byId.get(id);
      if (existing) {
        if (!existing.variants.includes(variant)) existing.variants.push(variant);
        existing.isFont = existing.variants.every((v) => v === "font");
      } else {
        byId.set(id, { id, variants: [variant], isFont: variant === "font" });
      }
    };
    for (const row of uploadedAssets) {
      addVariant(row.id, row.variant);
    }
    for (const d of Object.values(book?.docs || {}) as any[]) {
      for (const a of d.art || []) addVariant(a, "proxy");
      for (const sl of d.slots || []) {
        if (sl.asset) addVariant(sl.asset, "proxy");
        for (const c of sl.candidates || []) addVariant(c, "proxy");
      }
    }
    for (const design of Object.values(draft?.design || {}) as any[]) {
      if (design?.image) addVariant(design.image, "proxy");
      for (const img of Object.values(design?.images || {}) as any[]) {
        if (typeof img === "string") addVariant(img, "proxy");
      }
    }
    for (const fn of collectCustomFonts(book, draft)) {
      addVariant(fn, "font");
    }
    const items = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id, "en"));
    return {
      images: items.filter((item) => !item.isFont),
      fonts: items.filter((item) => item.variants.includes("font")),
    };
  }, [uploadedAssets, book, draft]);

  if (!book || !draft) return null;

  const volumes: string[] = draft.volumes || book.volumes || [];
  const order: string[] = draft.orders[vol] || [];
  const doc = book.docs[docId];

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
              ["Templates", <LayoutTemplate key="tpl" />],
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
            title={
              localUndo.length
                ? "Undo local edit (Ctrl/Cmd+Z)"
                : canServerUndo
                  ? "Undo last saved commit (Ctrl/Cmd+Z)"
                  : "Undo (Ctrl/Cmd+Z)"
            }
            disabled={historyBusy || saving || (!localUndo.length && !canServerUndo)}
            onClick={() => void handleUndo()}
          >
            <Undo2 />
          </button>
          <button
            title={
              localRedo.length
                ? "Redo local edit (Ctrl/Cmd+Shift+Z)"
                : canServerRedo
                  ? "Redo saved commit (Ctrl/Cmd+Shift+Z)"
                  : "Redo (Ctrl/Cmd+Shift+Z)"
            }
            disabled={historyBusy || saving || (!localRedo.length && !canServerRedo)}
            onClick={() => void handleRedo()}
          >
            <Redo2 />
          </button>
          <button
            className={autosave ? "active" : "outline"}
            title={
              autosave
                ? "Autosave on (saves locally and debounces 2.5s before committing)"
                : "Autosave off (manual Save only)"
            }
            onClick={toggleAutosave}
          >
            Auto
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
        {leftOpen && view !== "Publication" && view !== "Templates" && (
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
                            const recMsgs = changedSourceByDoc.get(d.id);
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
                                    {recMsgs && (
                                      <>
                                        {" "}
                                        <b
                                          className="rev-tag"
                                          style={{ background: "#fef3c7", color: "#9a3412" }}
                                          title={`Changed source (${recMsgs.length}): ${recMsgs.join(" · ")}`}
                                        >
                                          Changed source
                                        </b>
                                      </>
                                    )}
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
                      const navPages = context && !sandbox ? physical : pages;
                      const pgIdx = navPages.findIndex((p) =>
                        p.ops.some((o: any) => o.part === pt.id && o.owner === docId),
                      );
                      const localPage =
                        pgIdx >= 0
                          ? (navPages[pgIdx]?.owners?.[docId] ?? navPages[pgIdx]?.index ?? pgIdx)
                          : 0;
                      if (pgIdx >= 0) {
                        setPageIdx(context && !sandbox ? pgIdx : Math.max(0, localPage));
                      }
                      if (view !== "Proof") setView("Proof");
                      setTarget({ owner: docId, part: pt.id, page: Math.max(0, localPage) });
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
                            const navPages = context && !sandbox ? physical : pages;
                            const pgIdx = navPages.findIndex((p) =>
                              p.ops.some((o: any) => o.slot === slotKey && o.owner === docId),
                            );
                            const localPage =
                              pgIdx >= 0
                                ? (navPages[pgIdx]?.owners?.[docId] ?? navPages[pgIdx]?.index ?? pgIdx)
                                : 0;
                            if (pgIdx >= 0) {
                              setPageIdx(context && !sandbox ? pgIdx : Math.max(0, localPage));
                            }
                            if (view !== "Proof") setView("Proof");
                            setTarget({ owner: docId, slot: slotKey, page: Math.max(0, localPage) });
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
                  const navPages = context && !sandbox ? physical : pages;
                  const placedPage = navPages.findIndex((p) =>
                    p.ops.some((o: any) => o.note === n.id && o.owner === docId),
                  );
                  const mode = draft.design?.[docId]?.notes?.[n.id]?.mode || "auto";
                  return (
                    <button
                      key={n.id}
                      className={target?.note === n.id ? "outline-item active" : "outline-item"}
                      onClick={() => {
                        const localPage =
                          placedPage >= 0
                            ? (navPages[placedPage]?.owners?.[docId] ??
                              navPages[placedPage]?.index ??
                              placedPage)
                            : 0;
                        if (placedPage >= 0) {
                          setPageIdx(context && !sandbox ? placedPage : Math.max(0, localPage));
                        }
                        if (view !== "Proof") setView("Proof");
                        setTarget({ owner: docId, note: n.id, page: Math.max(0, localPage) });
                        setRail("Design");
                      }}
                    >
                      <small>
                        {mode} {placedPage >= 0 ? `· p.${navPages[placedPage]?.folio}` : "· unplaced"}
                      </small>
                      <span>{n.text.slice(0, 56)}</span>
                    </button>
                  );
                })}
                {!(doc.notes || []).length && <p className="empty">No historian notes in this work.</p>}
              </div>
            )}

            {leftTab === "Assets" && (
              <div className="scroll pad outline-list">
                <small className="section-head">
                  Images ({assetCatalog.images.length}){assetsLoading ? " · loading…" : ""}
                </small>
                <div className="assets-grid">
                  {assetCatalog.images.map((item) => {
                    const thumbVariant = item.variants.includes("proxy") ? "proxy" : "art";
                    return (
                      <button
                        key={item.id}
                        className="asset-thumb"
                        title={`${item.id} (${item.variants.join(", ")}) — click to assign to ${selectedSlot}`}
                        onClick={() => {
                          if (docId) {
                            patchDoc(
                              docId,
                              selectedSlot === "lead"
                                ? { image: item.id }
                                : { images: { [selectedSlot]: item.id } },
                              "Select artwork",
                            );
                            setAuditionAsset("");
                            setRail("Art");
                            setToast(`Assigned ${item.id} to ${selectedSlot}`);
                          } else {
                            setAuditionAsset(item.id);
                            setRail("Art");
                          }
                        }}
                      >
                        <MediaImg src={mediaUrl(item.id, thumbVariant)} />
                        <small>{item.id.slice(0, 14)}</small>
                        <small>{item.variants.filter((v) => v !== "font").join(" · ")}</small>
                      </button>
                    );
                  })}
                </div>
                {!assetCatalog.images.length && !assetsLoading && (
                  <p className="empty">No image assets uploaded or referenced yet.</p>
                )}

                {assetCatalog.fonts.length > 0 && (
                  <>
                    <small className="section-head">Fonts ({assetCatalog.fonts.length})</small>
                    {assetCatalog.fonts.map((item) => (
                      <button
                        key={`font-${item.id}`}
                        className="outline-item"
                        title={`${item.id} (font)`}
                        onClick={() => {
                          setRail("Design");
                          setToast(`Font ${item.id} available in Design inspector`);
                        }}
                      >
                        <small>
                          <FileType style={{ width: 12, height: 12, verticalAlign: -2 }} /> font
                        </small>
                        <span>{item.id}</span>
                      </button>
                    ))}
                  </>
                )}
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
          {view === "Templates" && <TemplatesStudio />}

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
                    disabled={!canPrev}
                    title={pageStep > 1 ? "Previous spread ([)" : "Previous page ([)"}
                    onClick={goPrevPage}
                  >
                    <ChevronLeft />
                  </button>
                  <small>
                    p.{" "}
                    {visibleLeaves.length > 1
                      ? `${visibleLeaves[0]?.folio || 1}–${visibleLeaves[visibleLeaves.length - 1]?.folio || 1}`
                      : current?.folio || 1}{" "}
                    / {totalPages || 1}
                  </small>
                  <button
                    disabled={!canNext}
                    title={pageStep > 1 ? "Next spread (])" : "Next page (])"}
                    onClick={goNextPage}
                  >
                    <ChevronRight />
                  </button>
                </div>
                <button title="Toggle inspector" onClick={toggleRight}>
                  <PanelRight />
                </button>
              </div>

              {sandbox && (
                <div className={`sandbox-bar ${sandboxFit && !sandboxFit.fits ? "warn" : "ok"}`}>
                  <strong>Unconstrained Sandbox</strong>
                  <span>
                    {sandboxFit
                      ? `Sandbox: ${sandboxFit.sandboxCount} pp · Constrained slot: ${sandboxFit.actualCount} pp · ${
                          sandboxFit.fits ? "Fits within slot" : "Exceeds current page budget"
                        }`
                      : "Checking fit…"}
                  </span>
                  <div className="row">
                    <button className="primary" onClick={applySandbox}>
                      Apply to work
                    </button>
                    <button className="outline" onClick={discardSandbox}>
                      Discard sandbox
                    </button>
                  </div>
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

        {rightOpen && view !== "Production" && view !== "Publication" && view !== "Templates" && (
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
              {rail === "Design" && <DesignInspector activePage={current} inventory={inventory} />}
              {rail === "Art" && <ArtDeck activePage={current} visibleLeaves={visibleLeaves} />}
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
const yarnEdition = new URLSearchParams(location.search).get("yarn_edition");

connect()
  .then(async (ready) => {
    if (!ready) {
      await signIn();
      return;
    }
    if (!publication && yarnEdition) {
      root.render(
        <div className="shelf">
          <small>Presswright</small>
          <h1>Opening from Yarnomancy…</h1>
        </div>,
      );
      const r = await api("create_publication", {
        edition: yarnEdition,
        openExisting: true,
      });
      location.replace("?publication=" + encodeURIComponent(r.publication));
      return;
    }
    if (!publication) {
      root.render(<LibraryView />);
      return;
    }
    const { book, state } = await api("open_publication");
    document.title = `${book.title} · Presswright`;
    await loadStudioFonts(book, state);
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
