import { create } from "zustand";
import { send } from "./api";

export type ViewMode =
  | "Publication"
  | "Templates"
  | "Proof"
  | "Storyboard"
  | "Pages"
  | "Compare"
  | "Production";
export type TemplateStudioTab = "templates" | "backgrounds" | "chapterHeaders" | "running";
export type RailTab = "Design" | "Art" | "Review" | "History";
export type LeftTab = "Works" | "Outline" | "Notes" | "Assets";
export type ProofMode = "Clean" | "Guides" | "Binding" | "Bleed" | "Grayscale" | "Reading";

export function mergePatch(target: any, patch: any): any {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) {
    return structuredClone(patch);
  }
  const out: any =
    target && typeof target === "object" && !Array.isArray(target) ? { ...target } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) {
      delete out[k];
    } else {
      out[k] = mergePatch(out[k], v);
    }
  }
  return out;
}

function deepEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return Object.is(a, b);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const ak = Object.keys(a).filter((k) => a[k] !== undefined);
  const bk = Object.keys(b).filter((k) => b[k] !== undefined);
  if (ak.length !== bk.length) return false;
  for (const k of ak) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!deepEqual(a[k], b[k])) return false;
  }
  return true;
}

function diffState(committed: any, draft: any) {
  const payload: Record<string, any> = {};
  if (!deepEqual(committed.settings || {}, draft.settings || {})) {
    payload.settings = buildNullDiff(committed.settings || {}, draft.settings || {});
  }
  if (!deepEqual(committed.templates || {}, draft.templates || {})) {
    payload.templates = buildNullDiff(committed.templates || {}, draft.templates || {});
  }
  if (
    !deepEqual(committed.orders || [], draft.orders || []) ||
    !deepEqual(committed.volumes || [], draft.volumes || [])
  ) {
    payload.orders = draft.orders;
    payload.volumes = draft.volumes;
  }
  const allIds = new Set([
    ...Object.keys(committed.design || {}),
    ...Object.keys(draft.design || {}),
  ]);
  const changes: any[] = [];
  for (const id of allIds) {
    const a = committed.design?.[id] || {};
    const b = draft.design?.[id] || {};
    if (!deepEqual(a, b)) {
      changes.push({ id, patch: buildNullDiff(a, b) });
    }
  }
  if (changes.length) payload.changes = changes;
  return payload;
}

function buildNullDiff(before: any, after: any): any {
  if (
    after === null ||
    typeof after !== "object" ||
    Array.isArray(after) ||
    before === null ||
    typeof before !== "object" ||
    Array.isArray(before)
  ) {
    return structuredClone(after);
  }
  const out: Record<string, any> = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const k of keys) {
    if (!(k in after) || after[k] === undefined) {
      if (before[k] !== undefined) out[k] = null;
    } else if (!deepEqual(before[k], after[k])) {
      out[k] = buildNullDiff(before[k], after[k]);
    }
  }
  return out;
}

const MAX_LOCAL_UNDO = 60;

export interface StudioStore {
  book: any;
  committed: any;
  draft: any;
  branch: string;
  localUndo: any[];
  localRedo: any[];
  dirty: boolean;
  lastLabel: string;
  saving: boolean;
  autosave: boolean;
  toast: string;

  view: ViewMode;
  templateTab: TemplateStudioTab;
  rail: RailTab;
  leftTab: LeftTab;
  proofMode: ProofMode;
  zoom: number;
  context: boolean;
  single: boolean;
  sandbox: boolean;
  sandboxBaseline: any | null;
  sandboxPreUndo: any[];
  sandboxPreRedo: any[];
  fontReloadTick: number;
  leftOpen: boolean;
  rightOpen: boolean;
  jumpOpen: boolean;
  syncOpen: boolean;

  docId: string;
  vol: number;
  pageIdx: number;
  search: string;
  collapsedGroups: string[];
  batchSelected: string[];
  assetDimensions: Record<string, { width: number; height: number }>;
  savedView: {
    view: ViewMode;
    docId: string;
    vol: number;
    pageIdx: number;
    zoom: number;
    context: boolean;
    scrollTop: number;
    target: any;
  } | null;

  target: any;
  selectedSlot: string;
  auditionAsset: string;
  cropMode: boolean;
  layerPath: string[];
  pinDraft: { page: number; region: number[]; owner: string; part?: string; quote?: string } | null;

  init: (book: any, state: any) => void;
  syncFromServer: (state: any, book?: any) => void;
  setToast: (msg: string) => void;
  toggleAutosave: () => void;
  setView: (view: ViewMode) => void;
  setTemplateTab: (tab: TemplateStudioTab) => void;
  openTemplates: (tab?: TemplateStudioTab) => void;
  setRail: (rail: RailTab) => void;
  setLeftTab: (tab: LeftTab) => void;
  setProofMode: (mode: ProofMode) => void;
  setZoom: (zoom: number) => void;
  toggleContext: (folio?: number) => void;
  toggleSingle: () => void;
  toggleSandbox: () => void;
  applySandbox: () => void;
  discardSandbox: () => void;
  triggerFontReload: () => void;
  toggleLeft: () => void;
  toggleRight: () => void;
  setJumpOpen: (open: boolean) => void;
  setSyncOpen: (open: boolean) => void;
  setSearch: (q: string) => void;
  toggleGroup: (group: string) => void;
  toggleBatch: (id: string) => void;
  clearBatch: () => void;
  recordAssetDimensions: (asset: string, width: number, height: number) => void;

  openDoc: (id: string, pageIdx?: number, keepContext?: boolean) => void;
  jumpToDiagnostic: (id: string, pageIdx?: number, target?: any) => void;
  returnFromDiagnostic: () => void;
  setVol: (vol: number) => void;
  setPageIdx: (page: number) => void;
  setTarget: (target: any) => void;
  setSelectedSlot: (slot: string) => void;
  setAuditionAsset: (asset: string) => void;
  setCropMode: (on: boolean) => void;
  setLayerPath: (path: string[]) => void;
  setPinDraft: (
    pin: { page: number; region: number[]; owner: string; part?: string; quote?: string } | null,
  ) => void;
  setBranch: (branch: string, state: any) => void;

  // Local-first mutations: zero network/DB calls!
  mutateDraft: (fn: (draft: any) => void, label: string, pushUndo?: boolean) => void;
  patchDoc: (id: string, patch: any, label?: string, pushUndo?: boolean) => void;
  patchSettings: (patch: any, label?: string, pushUndo?: boolean) => void;
  patchTemplates: (patch: any, label?: string, pushUndo?: boolean) => void;
  setArrangement: (orders: string[][], volumes: string[], label?: string) => void;
  snapshotUndo: () => void;
  undoLocal: () => void;
  redoLocal: () => void;
  discard: () => void;
  commit: (label?: string, silent?: boolean) => Promise<boolean>;
}

function restoreFromSandbox(s: StudioStore) {
  if (!s.sandbox) return {};
  const restored = s.sandboxBaseline ? structuredClone(s.sandboxBaseline) : s.draft;
  const isDirty =
    s.committed && restored ? Object.keys(diffState(s.committed, restored)).length > 0 : false;
  return {
    draft: restored,
    dirty: isDirty,
    sandbox: false,
    sandboxBaseline: null,
    sandboxPreUndo: [],
    sandboxPreRedo: [],
    localUndo: s.sandboxPreUndo,
    localRedo: s.sandboxPreRedo,
  };
}

export const useStudio = create<StudioStore>((set, get) => ({
  book: null,
  committed: null,
  draft: null,
  branch: "",
  localUndo: [],
  localRedo: [],
  dirty: false,
  lastLabel: "",
  saving: false,
  autosave: true,
  toast: "",

  view: "Proof",
  templateTab: "templates",
  rail: "Design",
  leftTab: "Works",
  proofMode: "Clean",
  zoom: 100,
  context: false,
  single: false,
  sandbox: false,
  sandboxBaseline: null,
  sandboxPreUndo: [],
  sandboxPreRedo: [],
  fontReloadTick: 0,
  leftOpen: typeof window !== "undefined" ? window.innerWidth > 960 : true,
  rightOpen: typeof window !== "undefined" ? window.innerWidth > 760 : true,
  jumpOpen: false,
  syncOpen: false,

  docId: "",
  vol: 0,
  pageIdx: 0,
  search: "",
  collapsedGroups: [],
  batchSelected: [],
  assetDimensions: {},
  savedView: null,

  target: null,
  selectedSlot: "lead",
  auditionAsset: "",
  cropMode: false,
  layerPath: [],
  pinDraft: null,

  init: (book, state) => {
    const firstId = state.orders?.[0]?.[0] || "";
    set({
      book,
      committed: structuredClone(state),
      draft: structuredClone(state),
      docId: firstId,
      vol: 0,
      pageIdx: 0,
      dirty: false,
      localUndo: [],
      localRedo: [],
      sandbox: false,
      sandboxBaseline: null,
      sandboxPreUndo: [],
      sandboxPreRedo: [],
    });
  },

  syncFromServer: (state, book) => {
    const cur = get();
    const nextCommitted = structuredClone(state);
    if (!cur.dirty) {
      set({
        ...(book ? { book } : {}),
        committed: nextCommitted,
        draft: structuredClone(state),
        localUndo: [],
        localRedo: [],
        ...(cur.sandbox
          ? {
              sandboxBaseline: structuredClone(state),
              sandboxPreUndo: [],
              sandboxPreRedo: [],
            }
          : {}),
      });
      return;
    }
    const nextDraft = structuredClone(cur.draft);
    const nextSandboxBaseline =
      cur.sandbox && cur.sandboxBaseline ? structuredClone(cur.sandboxBaseline) : cur.sandboxBaseline;
    for (const k of [
      "threads",
      "proposals",
      "pendingSource",
      "reconciliation",
      "alternatives",
      "releases",
      "history",
      "revision",
      "undo",
      "redo",
      "fonts",
    ]) {
      if (k in nextCommitted) {
        nextDraft[k] = structuredClone(nextCommitted[k]);
        if (nextSandboxBaseline) nextSandboxBaseline[k] = structuredClone(nextCommitted[k]);
      }
    }
    set({
      ...(book ? { book } : {}),
      committed: nextCommitted,
      draft: nextDraft,
      ...(cur.sandbox ? { sandboxBaseline: nextSandboxBaseline } : {}),
    });
  },

  setToast: (toast) => set({ toast }),
  toggleAutosave: () => set((s) => ({ autosave: !s.autosave })),
  setView: (view) => set({ view, cropMode: false, pinDraft: null }),
  setTemplateTab: (templateTab) => set({ templateTab }),
  openTemplates: (tab) =>
    set((s) => ({
      view: "Templates",
      templateTab: tab || s.templateTab,
      cropMode: false,
      pinDraft: null,
    })),
  setRail: (rail) => set({ rail, rightOpen: true }),
  setLeftTab: (leftTab) => set({ leftTab, leftOpen: true }),
  setProofMode: (proofMode) => set({ proofMode }),
  setZoom: (zoom) => set({ zoom: Math.max(40, Math.min(240, Math.round(zoom))) }),
  toggleContext: (folio) =>
    set((s) => ({
      context: !s.context,
      pageIdx: !s.context && folio && folio > 0 ? folio - 1 : 0,
    })),
  toggleSingle: () => set((s) => ({ single: !s.single })),
  toggleSandbox: () =>
    set((s) => {
      if (!s.sandbox) {
        return {
          sandbox: true,
          sandboxBaseline: s.draft ? structuredClone(s.draft) : null,
          sandboxPreUndo: s.localUndo,
          sandboxPreRedo: s.localRedo,
          localUndo: [],
          localRedo: [],
        };
      }
      const hadSandboxChanges = Boolean(
        s.sandboxBaseline && s.draft && !deepEqual(s.sandboxBaseline, s.draft),
      );
      return {
        ...restoreFromSandbox(s),
        cropMode: false,
        toast: hadSandboxChanges ? "Exited sandbox (discarded unapplied edits)" : "Exited sandbox",
      };
    }),
  applySandbox: () =>
    set((s) => {
      if (!s.sandbox) return s;
      const changed = Boolean(
        s.sandboxBaseline && s.draft && !deepEqual(s.sandboxBaseline, s.draft),
      );
      const nextUndo = changed
        ? [...s.sandboxPreUndo, structuredClone(s.sandboxBaseline)].slice(-MAX_LOCAL_UNDO)
        : s.sandboxPreUndo;
      const nextRedo = changed ? [] : s.sandboxPreRedo;
      const isDirty =
        s.committed && s.draft ? Object.keys(diffState(s.committed, s.draft)).length > 0 : s.dirty;
      return {
        sandbox: false,
        sandboxBaseline: null,
        sandboxPreUndo: [],
        sandboxPreRedo: [],
        localUndo: nextUndo,
        localRedo: nextRedo,
        dirty: isDirty,
        toast: changed ? "Applied sandbox edits to draft" : "Exited sandbox",
      };
    }),
  discardSandbox: () =>
    set((s) => {
      if (!s.sandbox) return s;
      return {
        ...restoreFromSandbox(s),
        cropMode: false,
        toast: "Discarded sandbox edits",
      };
    }),
  triggerFontReload: () => set((s) => ({ fontReloadTick: s.fontReloadTick + 1 })),
  toggleLeft: () => set((s) => ({ leftOpen: !s.leftOpen })),
  toggleRight: () => set((s) => ({ rightOpen: !s.rightOpen })),
  setJumpOpen: (jumpOpen) => set({ jumpOpen }),
  setSyncOpen: (syncOpen) => set({ syncOpen }),
  setSearch: (search) => set({ search }),
  toggleGroup: (group) =>
    set((s) => ({
      collapsedGroups: s.collapsedGroups.includes(group)
        ? s.collapsedGroups.filter((g) => g !== group)
        : [...s.collapsedGroups, group],
    })),
  toggleBatch: (id) =>
    set((s) => ({
      batchSelected: s.batchSelected.includes(id)
        ? s.batchSelected.filter((x) => x !== id)
        : [...s.batchSelected, id],
    })),
  clearBatch: () => set({ batchSelected: [] }),
  recordAssetDimensions: (asset, width, height) =>
    set((s) => {
      const prev = s.assetDimensions[asset];
      if (prev && prev.width === width && prev.height === height) return s;
      return { assetDimensions: { ...s.assetDimensions, [asset]: { width, height } } };
    }),

  openDoc: (id, pageIdx = 0, keepContext = false) => {
    const s = get();
    if (!s.book?.docs?.[id]) {
      set({ toast: "Work not present in current source" });
      return;
    }
    const restored = restoreFromSandbox(s);
    const activeDraft = (restored as any).draft ?? s.draft;
    const destVol = activeDraft.orders.findIndex((o: string[]) => o.includes(id));
    set({
      ...restored,
      docId: id,
      vol: destVol >= 0 ? destVol : s.vol,
      pageIdx: Math.max(0, pageIdx),
      view: "Proof",
      context: keepContext ? s.context : false,
      sandbox: false,
      sandboxBaseline: null,
      sandboxPreUndo: [],
      sandboxPreRedo: [],
      target: null,
      selectedSlot: "lead",
      auditionAsset: "",
      cropMode: false,
      layerPath: [],
      pinDraft: null,
    });
  },

  jumpToDiagnostic: (id, pageIdx = 0, target = null) => {
    const s = get();
    const scrollTop =
      typeof document !== "undefined" ? document.querySelector(".desk")?.scrollTop || 0 : 0;
    const snapshot = s.savedView || {
      view: s.view,
      docId: s.docId,
      vol: s.vol,
      pageIdx: s.pageIdx,
      zoom: s.zoom,
      context: s.context,
      scrollTop,
      target: s.target,
    };
    const restored = restoreFromSandbox(s);
    const activeDraft = (restored as any).draft ?? s.draft;
    const destVol = id
      ? activeDraft.orders.findIndex((o: string[]) => o.includes(id))
      : s.vol;
    set({
      ...restored,
      savedView: snapshot,
      ...(id && s.book?.docs?.[id] ? { docId: id } : {}),
      vol: destVol >= 0 ? destVol : s.vol,
      pageIdx: Math.max(0, pageIdx),
      view: "Proof",
      context: !id,
      sandbox: false,
      sandboxBaseline: null,
      sandboxPreUndo: [],
      sandboxPreRedo: [],
      target,
      cropMode: false,
      pinDraft: null,
    });
  },

  returnFromDiagnostic: () => {
    const s = get();
    if (!s.savedView) return;
    const { scrollTop, ...rest } = s.savedView;
    set({
      ...rest,
      savedView: null,
      cropMode: false,
      pinDraft: null,
    });
    if (typeof requestAnimationFrame === "function" && typeof document !== "undefined") {
      requestAnimationFrame(() => {
        const desk = document.querySelector(".desk");
        if (desk) desk.scrollTop = scrollTop;
      });
    }
  },

  setVol: (vol) => {
    const s = get();
    const restored = restoreFromSandbox(s);
    const activeDraft = (restored as any).draft ?? s.draft;
    const first = activeDraft?.orders?.[vol]?.[0];
    set({
      ...restored,
      vol,
      ...(first ? { docId: first } : {}),
      pageIdx: 0,
      target: null,
      cropMode: false,
    });
  },

  setPageIdx: (pageIdx) => set({ pageIdx: Math.max(0, pageIdx) }),
  setTarget: (target) =>
    set((s) => ({
      target,
      cropMode: target?.slot && target.slot === s.target?.slot ? s.cropMode : false,
      ...(target?.slot ? { selectedSlot: target.slot } : {}),
    })),
  setSelectedSlot: (selectedSlot) => set({ selectedSlot, auditionAsset: "" }),
  setAuditionAsset: (auditionAsset) => set({ auditionAsset }),
  setCropMode: (cropMode) => set({ cropMode }),
  setLayerPath: (layerPath) => set({ layerPath }),
  setPinDraft: (pinDraft) => set({ pinDraft }),
  setBranch: (branch, state) =>
    set({
      branch,
      committed: structuredClone(state),
      draft: structuredClone(state),
      dirty: false,
      localUndo: [],
      localRedo: [],
      sandbox: false,
      sandboxBaseline: null,
      sandboxPreUndo: [],
      sandboxPreRedo: [],
    }),

  snapshotUndo: () => {
    const s = get();
    const undo = [...s.localUndo, structuredClone(s.draft)].slice(-MAX_LOCAL_UNDO);
    set({ localUndo: undo, localRedo: [] });
  },

  mutateDraft: (fn, label, pushUndo = true) => {
    const s = get();
    const next = structuredClone(s.draft);
    fn(next);
    const undo = pushUndo
      ? [...s.localUndo, structuredClone(s.draft)].slice(-MAX_LOCAL_UNDO)
      : s.localUndo;
    const isDirty = Object.keys(diffState(s.committed, next)).length > 0;
    set({
      draft: next,
      localUndo: undo,
      localRedo: pushUndo ? [] : s.localRedo,
      dirty: isDirty,
      lastLabel: label,
    });
  },

  patchDoc: (id, patch, label = "Adjust layout", pushUndo = true) => {
    get().mutateDraft(
      (d) => {
        d.design = d.design || {};
        d.design[id] = mergePatch(d.design[id] || {}, patch);
      },
      label,
      pushUndo,
    );
  },

  patchSettings: (patch, label = "Update settings", pushUndo = true) => {
    get().mutateDraft(
      (d) => {
        d.settings = mergePatch(d.settings || {}, patch);
      },
      label,
      pushUndo,
    );
  },

  patchTemplates: (patch, label = "Update template", pushUndo = true) => {
    get().mutateDraft(
      (d) => {
        d.templates = mergePatch(d.templates || {}, patch);
      },
      label,
      pushUndo,
    );
  },

  setArrangement: (orders, volumes, label = "Arrange works") => {
    get().mutateDraft(
      (d) => {
        d.orders = orders;
        d.volumes = volumes;
      },
      label,
      true,
    );
  },

  undoLocal: () => {
    const s = get();
    if (!s.localUndo.length) return;
    const prev = s.localUndo[s.localUndo.length - 1];
    const undo = s.localUndo.slice(0, -1);
    const redo = [...s.localRedo, structuredClone(s.draft)].slice(-MAX_LOCAL_UNDO);
    const isDirty = Object.keys(diffState(s.committed, prev)).length > 0;
    set({ draft: prev, localUndo: undo, localRedo: redo, dirty: isDirty });
  },

  redoLocal: () => {
    const s = get();
    if (!s.localRedo.length) return;
    const next = s.localRedo[s.localRedo.length - 1];
    const redo = s.localRedo.slice(0, -1);
    const undo = [...s.localUndo, structuredClone(s.draft)].slice(-MAX_LOCAL_UNDO);
    const isDirty = Object.keys(diffState(s.committed, next)).length > 0;
    set({ draft: next, localUndo: undo, localRedo: redo, dirty: isDirty });
  },

  discard: () => {
    const s = get();
    set({
      draft: structuredClone(s.committed),
      localUndo: [],
      localRedo: [],
      dirty: false,
      sandbox: false,
      sandboxBaseline: null,
      sandboxPreUndo: [],
      sandboxPreRedo: [],
      cropMode: false,
      toast: "Discarded uncommitted edits",
    });
  },

  commit: async (label, silent = false) => {
    const s = get();
    if (s.sandbox) {
      if (!silent) {
        set({
          toast: "Sandbox is active — click Apply to work or Discard sandbox before saving.",
        });
      }
      return false;
    }
    if (!s.dirty || s.saving) return true;
    const diff = diffState(s.committed, s.draft);
    if (!Object.keys(diff).length) {
      set({ dirty: false });
      return true;
    }
    const savingSnapshot = structuredClone(s.draft);
    set({ saving: true });
    try {
      const op = s.branch ? "edit_alternative" : "apply_change_set";
      const opKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      await send(op, {
        expected: s.committed.revision,
        ...(s.branch ? { alternative: s.branch } : {}),
        label: label || s.lastLabel || "Edit layout",
        operationKey: opKey,
        ...diff,
      });
      const fresh = await send("state", s.branch ? { alternative: s.branch } : {});
      // If user kept editing locally while the debounced save was in flight, preserve their newer local edits!
      const latest = get();
      const editedDuringSave = !deepEqual(latest.draft, savingSnapshot);
      if (editedDuringSave) {
        const mergedDraft = structuredClone(latest.draft);
        mergedDraft.revision = fresh.revision;
        mergedDraft.undo = fresh.undo;
        mergedDraft.redo = fresh.redo;
        mergedDraft.history = fresh.history;
        set({
          committed: structuredClone(fresh),
          draft: mergedDraft,
          dirty: Object.keys(diffState(fresh, mergedDraft)).length > 0,
          saving: false,
          ...(silent ? {} : { toast: `Saved · r${fresh.revision}` }),
        });
      } else {
        set({
          committed: structuredClone(fresh),
          draft: structuredClone(fresh),
          dirty: false,
          localUndo: [],
          localRedo: [],
          sandbox: false,
          sandboxBaseline: null,
          sandboxPreUndo: [],
          sandboxPreRedo: [],
          saving: false,
          ...(silent ? {} : { toast: `Saved · r${fresh.revision}` }),
        });
      }
      return true;
    } catch (e: any) {
      set({ saving: false, toast: e.message || String(e) });
      return false;
    }
  },
}));
