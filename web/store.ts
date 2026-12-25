import { create } from "zustand";
import { send } from "./api";

export type ViewMode = "Proof" | "Storyboard" | "Pages" | "Production";
export type RailTab = "Design" | "Art" | "Review" | "History";
export type ProofMode = "Clean" | "Guides" | "Binding" | "Grayscale" | "Reading";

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

function diffState(committed: any, draft: any) {
  const payload: Record<string, any> = {};
  if (JSON.stringify(committed.settings) !== JSON.stringify(draft.settings)) {
    payload.settings = buildNullDiff(committed.settings || {}, draft.settings || {});
  }
  if (JSON.stringify(committed.templates) !== JSON.stringify(draft.templates)) {
    payload.templates = buildNullDiff(committed.templates || {}, draft.templates || {});
  }
  if (
    JSON.stringify(committed.orders) !== JSON.stringify(draft.orders) ||
    JSON.stringify(committed.volumes) !== JSON.stringify(draft.volumes)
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
    if (JSON.stringify(a) !== JSON.stringify(b)) {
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
    if (!(k in after)) {
      out[k] = null;
    } else if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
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
  toast: string;

  view: ViewMode;
  rail: RailTab;
  proofMode: ProofMode;
  zoom: number;
  context: boolean;
  single: boolean;
  leftOpen: boolean;
  rightOpen: boolean;

  docId: string;
  vol: number;
  pageIdx: number;
  search: string;
  collapsedGroups: string[];
  batchSelected: string[];

  target: any;
  selectedSlot: string;
  auditionAsset: string;
  cropMode: boolean;
  layerPath: string[];
  pinDraft: { page: number; region: number[]; owner: string } | null;

  init: (book: any, state: any) => void;
  syncFromServer: (state: any, book?: any) => void;
  setToast: (msg: string) => void;
  setView: (view: ViewMode) => void;
  setRail: (rail: RailTab) => void;
  setProofMode: (mode: ProofMode) => void;
  setZoom: (zoom: number) => void;
  toggleContext: () => void;
  toggleSingle: () => void;
  toggleLeft: () => void;
  toggleRight: () => void;
  setSearch: (q: string) => void;
  toggleGroup: (group: string) => void;
  toggleBatch: (id: string) => void;
  clearBatch: () => void;

  openDoc: (id: string) => void;
  setVol: (vol: number) => void;
  setPageIdx: (page: number) => void;
  setTarget: (target: any) => void;
  setSelectedSlot: (slot: string) => void;
  setAuditionAsset: (asset: string) => void;
  setCropMode: (on: boolean) => void;
  setLayerPath: (path: string[]) => void;
  setPinDraft: (pin: { page: number; region: number[]; owner: string } | null) => void;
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
  commit: (label?: string) => Promise<boolean>;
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
  toast: "",

  view: "Proof",
  rail: "Design",
  proofMode: "Clean",
  zoom: 100,
  context: false,
  single: false,
  leftOpen: typeof window !== "undefined" ? window.innerWidth > 960 : true,
  rightOpen: typeof window !== "undefined" ? window.innerWidth > 760 : true,

  docId: "",
  vol: 0,
  pageIdx: 0,
  search: "",
  collapsedGroups: [],
  batchSelected: [],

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
    });
  },

  syncFromServer: (state, book) => {
    const cur = get();
    set({
      ...(book ? { book } : {}),
      committed: structuredClone(state),
      ...(cur.dirty ? {} : { draft: structuredClone(state) }),
    });
  },

  setToast: (toast) => set({ toast }),
  setView: (view) => set({ view, cropMode: false, pinDraft: null }),
  setRail: (rail) => set({ rail, rightOpen: true }),
  setProofMode: (proofMode) => set({ proofMode }),
  setZoom: (zoom) => set({ zoom: Math.max(40, Math.min(240, Math.round(zoom))) }),
  toggleContext: () => set((s) => ({ context: !s.context })),
  toggleSingle: () => set((s) => ({ single: !s.single })),
  toggleLeft: () => set((s) => ({ leftOpen: !s.leftOpen })),
  toggleRight: () => set((s) => ({ rightOpen: !s.rightOpen })),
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

  openDoc: (id) => {
    const s = get();
    if (!s.book?.docs?.[id]) {
      set({ toast: "Work not present in current source" });
      return;
    }
    const destVol = s.draft.orders.findIndex((o: string[]) => o.includes(id));
    set({
      docId: id,
      vol: destVol >= 0 ? destVol : s.vol,
      pageIdx: 0,
      view: "Proof",
      target: null,
      selectedSlot: "lead",
      auditionAsset: "",
      cropMode: false,
      layerPath: [],
      pinDraft: null,
    });
  },

  setVol: (vol) => {
    const s = get();
    const first = s.draft?.orders?.[vol]?.[0];
    set({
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
    const isDirty =
      JSON.stringify(diffState(s.committed, next)) !== "{}";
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
    const isDirty = JSON.stringify(diffState(s.committed, prev)) !== "{}";
    set({ draft: prev, localUndo: undo, localRedo: redo, dirty: isDirty });
  },

  redoLocal: () => {
    const s = get();
    if (!s.localRedo.length) return;
    const next = s.localRedo[s.localRedo.length - 1];
    const redo = s.localRedo.slice(0, -1);
    const undo = [...s.localUndo, structuredClone(s.draft)].slice(-MAX_LOCAL_UNDO);
    const isDirty = JSON.stringify(diffState(s.committed, next)) !== "{}";
    set({ draft: next, localUndo: undo, localRedo: redo, dirty: isDirty });
  },

  discard: () => {
    const s = get();
    set({
      draft: structuredClone(s.committed),
      localUndo: [],
      localRedo: [],
      dirty: false,
      cropMode: false,
      toast: "Discarded uncommitted edits",
    });
  },

  commit: async (label) => {
    const s = get();
    if (!s.dirty || s.saving) return true;
    const diff = diffState(s.committed, s.draft);
    if (!Object.keys(diff).length) {
      set({ dirty: false });
      return true;
    }
    set({ saving: true });
    try {
      const op = s.branch ? "edit_alternative" : "apply_change_set";
      await send(op, {
        expected: s.committed.revision,
        ...(s.branch ? { alternative: s.branch } : {}),
        label: label || s.lastLabel || "Edit layout",
        ...diff,
      });
      const fresh = await send("state", s.branch ? { alternative: s.branch } : {});
      set({
        committed: structuredClone(fresh),
        draft: structuredClone(fresh),
        dirty: false,
        localUndo: [],
        localRedo: [],
        saving: false,
        toast: `Saved · r${fresh.revision}`,
      });
      return true;
    } catch (e: any) {
      set({ saving: false, toast: e.message || String(e) });
      return false;
    }
  },
}));
