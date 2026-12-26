import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CornerDownRight,
  FileType,
  Lock,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Type,
  Unlock,
  Upload,
} from "lucide-react";
import { send, uploadAsset } from "../api";
import { suggestions } from "../bindings";
import {
  bindDocument,
  compose,
  displayText,
  fonts,
  graphemes,
  names,
  style,
  styleSources,
} from "../engine";
import { Inheritance } from "../Inheritance";
import { promote } from "../templates";
import { describe } from "../typography";
import { useStudio } from "../store";
import { Scrubber, Segmented, SwatchPicker } from "./Scrubber";

function findLayerByPath(layers: any[], path: string[]): any {
  if (!path.length || !Array.isArray(layers)) return null;
  let cur: any = null;
  let list = layers;
  for (const id of path) {
    cur = list.find((l) => l.id === id);
    if (!cur) return null;
    list = cur.children || [];
  }
  return cur;
}

function findLayerPath(layers: any[], targetId: string, prefix: string[] = []): string[] | null {
  for (const l of layers || []) {
    const next = [...prefix, l.id];
    if (l.id === targetId) return next;
    if (l.children?.length) {
      const deeper = findLayerPath(l.children, targetId, next);
      if (deeper) return deeper;
    }
  }
  return null;
}

function updateLayerAtPath(layers: any[], path: string[], updater: (layer: any) => any): any[] {
  if (!path.length) return layers;
  const [head, ...rest] = path;
  return (layers || []).map((l) => {
    if (l.id !== head) return l;
    if (!rest.length) return updater(l);
    return { ...l, children: updateLayerAtPath(l.children || [], rest, updater) };
  });
}

function removeLayerAtPath(layers: any[], path: string[]): any[] {
  if (!path.length) return layers;
  const [head, ...rest] = path;
  if (!rest.length) return (layers || []).filter((l) => l.id !== head);
  return (layers || []).map((l) =>
    l.id === head ? { ...l, children: removeLayerAtPath(l.children || [], rest) } : l,
  );
}

function stripTemplateBindings(layers: any[]): any[] {
  const strip = (items: any[]): any[] =>
    items.map((layer) => {
      delete layer.partIndex;
      delete layer.anchorIndex;
      delete layer.slotIndex;
      if (Array.isArray(layer.children)) {
        layer.children = strip(layer.children);
      }
      return layer;
    });
  return strip(structuredClone(Array.isArray(layers) ? layers : []));
}

const OT_FEATURES = ["liga", "dlig", "smcp", "onum", "lnum", "swsh", "kern", "tnum"] as const;
const FALLBACK_MODES = ["margin", "overlay", "facing", "inline"] as const;
const GRAPHEME_WINDOW = 48;
const PARAGRAPH_STYLE_KEYS = [
  "size",
  "font",
  "leading",
  "tracking",
  "before",
  "after",
  "indent",
  "hanging",
  "dropLines",
  "align",
  "lastAlign",
  "hyphenate",
  "keep",
  "breakBefore",
  "language",
  "tabs",
  "color",
  "features",
  "axes",
] as const;

export function DesignInspector({
  activePage,
  inventory,
}: { activePage?: any; inventory?: Record<string, any> } = {}) {
  const {
    book,
    draft,
    docId,
    target,
    layerPath,
    setTarget,
    setLayerPath,
    openTemplates,
    patchDoc,
    patchSettings,
    patchTemplates,
    snapshotUndo,
    syncFromServer,
    setToast,
  } = useStudio();

  const [showOpenType, setShowOpenType] = useState(false);
  const [charIdx, setCharIdx] = useState(0);
  const [editCluster, setEditCluster] = useState(false);
  const [showFonts, setShowFonts] = useState(false);
  const [specimenText, setSpecimenText] = useState("Umbra∴go · Shale☽ Veil · 1842 fi fl");
  const [specimenRes, setSpecimenRes] = useState<any>(null);
  const [newTplName, setNewTplName] = useState("");
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [rankings, setRankings] = useState<any[] | null>(null);
  const [bindingRepair, setBindingRepair] = useState<any[] | null>(null);
  const [newRefDoc, setNewRefDoc] = useState("");
  const [newIdxTerm, setNewIdxTerm] = useState("");
  const [saveStyleOpen, setSaveStyleOpen] = useState(false);
  const [newStyleName, setNewStyleName] = useState("");
  const textSessionUndoRef = useRef(false);
  const shortTitleSessionUndoRef = useRef(false);

  const activeOwner = target?.owner || docId;
  const doc = book?.docs?.[activeOwner];

  const allDocs = useMemo(() => Object.values(book?.docs || {}) as any[], [book]);

  const bgAssets = useMemo(() => {
    const workAssets = [
      ...(doc?.art || []),
      ...(doc?.slots || []).flatMap((sl: any) =>
        [sl.asset, ...(sl.candidates || [])].filter(Boolean),
      ),
    ];
    const bookAssets = allDocs.flatMap((d: any) => [
      ...(d.art || []),
      ...(d.slots || []).flatMap((sl: any) =>
        [sl.asset, ...(sl.candidates || [])].filter(Boolean),
      ),
    ]);
    return Array.from(new Set<string>([...workAssets, ...bookAssets].filter(Boolean)));
  }, [allDocs, doc]);

  useEffect(() => {
    if (target?.letter != null) {
      setCharIdx(target.letter);
    }
  }, [target?.letter, target?.part]);

  useEffect(() => {
    setEditCluster(false);
  }, [target?.part, target?.letter]);

  useEffect(() => {
    textSessionUndoRef.current = false;
  }, [activeOwner, target?.layer]);

  useEffect(() => {
    shortTitleSessionUndoRef.current = false;
  }, [activeOwner, target?.layer, target?.note, target?.part]);

  if (!doc) return null;
  const t = style(doc, draft);
  const src = styleSources(doc, draft);
  const design = draft.design?.[activeOwner] || {};
  const allFonts = Array.from(
    new Set([...names, ...(book.fonts || []), ...(draft.fonts || [])]),
  );
  const namedTemplates = Object.keys(draft.templates || {});
  const ownLayers: any[] | null = Array.isArray(design.layers) ? design.layers : null;
  const templateLayers: any[] = Array.isArray(t.layers) ? t.layers : [];
  const effectiveLayers: any[] = ownLayers ?? templateLayers;

  const fontMeta = (() => {
    try {
      return describe(t.font || 0);
    } catch {
      return { name: allFonts[t.font || 0] || "Lora", features: [], axes: {}, permissions: {}, restricted: false };
    }
  })();

  function writableLayers(fromTemplate = false): any[] {
    if (!fromTemplate && ownLayers) return ownLayers;
    return stripTemplateBindings(templateLayers);
  }

  function addLayer(kind: "text" | "box", parentPath: string[] = [], fromTemplate = false) {
    const newItem =
      kind === "text"
        ? {
            id: crypto.randomUUID(),
            page: target?.page || 0,
            x: parentPath.length ? 10 : Math.round(t.margin + 20),
            y: parentPath.length ? 10 : Math.round(t.margin + 120),
            w: parentPath.length ? 140 : 180,
            h: 64,
            text: "Notice text",
            size: 11,
            border: 0.75,
            exclude: !parentPath.length,
          }
        : {
            id: crypto.randomUUID(),
            page: target?.page || 0,
            x: parentPath.length ? 10 : Math.round(t.margin + 20),
            y: parentPath.length ? 10 : Math.round(t.margin + 120),
            w: parentPath.length ? 140 : 180,
            h: 90,
            color: "#ede7d9",
            border: 0.75,
            exclude: !parentPath.length,
          };
    const base = writableLayers(fromTemplate);
    const nextLayers = parentPath.length
      ? updateLayerAtPath(base, parentPath, (parent) => ({
          ...parent,
          children: [...(parent.children || []), newItem],
        }))
      : [...base, newItem];
    patchDoc(activeOwner, { layers: nextLayers }, `Add ${kind} container`);
    const nextPath = [...parentPath, newItem.id];
    setLayerPath(nextPath);
    setTarget({ owner: activeOwner, layer: newItem.id, page: target?.page || 0 });
  }

  async function handleFontUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      await uploadAsset("font", f.name, f);
      const { committed, branch } = useStudio.getState();
      await send("register_font", {
        expected: committed.revision,
        asset: f.name,
      });
      syncFromServer(await send("state", branch ? { alternative: branch } : {}));
      (useStudio.getState() as any).triggerFontReload?.();
      setToast(`Uploaded & registered ${f.name}`);
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      e.target.value = "";
    }
  }

  function runSpecimen() {
    try {
      const idx = t.font || 0;
      const face = fonts[idx] || fonts[0];
      const missing: string[] = [];
      if (face) {
        for (const ch of Array.from(specimenText)) {
          if (ch.trim() && !face.charToGlyph(ch).index && !missing.includes(ch)) {
            missing.push(ch);
          }
        }
      }
      const faces = allFonts.map((fn, i) => {
        try {
          return describe(i);
        } catch {
          return { name: fn };
        }
      });
      setSpecimenRes({ index: idx, faces, missing });
    } catch (err: any) {
      setToast(err.message || String(err));
    }
  }

  // ── 1. CONTEXTUAL CONTAINER / GROUP INSPECTOR ────────────────────────────
  if (target?.layer) {
    let resolvedPath: string[] | null = null;
    let layerObj: any = null;
    let fromTemplate = false;

    if (ownLayers) {
      const ownPath =
        layerPath.length &&
        layerPath.at(-1) === target.layer &&
        findLayerByPath(ownLayers, layerPath)
          ? layerPath
          : findLayerPath(ownLayers, target.layer);
      if (ownPath) {
        resolvedPath = ownPath;
        layerObj = findLayerByPath(ownLayers, ownPath);
      }
    }

    if (!layerObj && templateLayers.length) {
      const tplPath =
        layerPath.length &&
        layerPath.at(-1) === target.layer &&
        findLayerByPath(templateLayers, layerPath)
          ? layerPath
          : findLayerPath(templateLayers, target.layer);
      if (tplPath) {
        resolvedPath = tplPath;
        layerObj = findLayerByPath(templateLayers, tplPath);
        fromTemplate = true;
      }
    }

    if (layerObj && resolvedPath) {
      const activePath = resolvedPath;
      const patchLayer = (patch: any, label = "Edit container", pushUndo = true) => {
        const nextLayers = updateLayerAtPath(writableLayers(fromTemplate), activePath, (cur) => ({
          ...cur,
          ...patch,
        }));
        patchDoc(activeOwner, { layers: nextLayers }, label, pushUndo);
      };

      return (
        <div className="panel-stack">
          <div className="row context-head">
            <button
              className="ghost-sm"
              onClick={() => {
                if (activePath.length > 1) {
                  const parentPath = activePath.slice(0, -1);
                  setLayerPath(parentPath);
                  setTarget({ owner: activeOwner, layer: parentPath.at(-1), page: target.page });
                } else {
                  setLayerPath([]);
                  setTarget(null);
                }
              }}
            >
              <ArrowLeft /> {activePath.length > 1 ? "Parent group" : "Work"}
            </button>
            <small>
              Container ({activePath.length}){fromTemplate ? " · Template" : ""}
            </small>
          </div>

          <div className="layer-crumb">
            {activePath.map((lid, idx) => (
              <button
                key={lid}
                className="ghost-sm"
                onClick={() => {
                  const sub = activePath.slice(0, idx + 1);
                  setLayerPath(sub);
                  setTarget({ owner: activeOwner, layer: lid, page: target.page });
                }}
              >
                {idx > 0 && <ChevronRight />}
                <span>{lid.slice(0, 10)}</span>
              </button>
            ))}
          </div>

          {!layerObj.sourcePart && (
            <>
              <small className="section-head">Content</small>
              <textarea
                rows={3}
                placeholder="Optional text inside container…"
                value={layerObj.text || ""}
                onChange={(e) => {
                  if (!textSessionUndoRef.current) {
                    snapshotUndo();
                    textSessionUndoRef.current = true;
                  }
                  patchLayer({ text: e.target.value || undefined }, "Edit container text", false);
                }}
                onBlur={() => {
                  textSessionUndoRef.current = false;
                }}
              />
            </>
          )}

          <div className="row">
            <select
              aria-label="Mount source passage"
              value={layerObj.sourcePart || ""}
              onChange={(e) =>
                patchLayer(
                  { sourcePart: e.target.value || undefined, partIndex: undefined },
                  "Mount passage",
                )
              }
            >
              <option value="">Free text / box</option>
              {(doc.parts || []).map((pt: any, i: number) => (
                <option key={pt.id} value={pt.id}>
                  Mount ¶{i + 1}: {pt.body.slice(0, 32)}
                </option>
              ))}
            </select>
          </div>

          <small className="section-head">Geometry &amp; Transform</small>
          <div className="scrub-grid">
            <Scrubber label="X" value={Number(layerObj.x || 0)} min={-40} max={700} step={1} unit=" pt" onStart={snapshotUndo} onChange={(x) => patchLayer({ x }, "Move X", false)} />
            <Scrubber label="Y" value={Number(layerObj.y || 0)} min={-40} max={900} step={1} unit=" pt" onStart={snapshotUndo} onChange={(y) => patchLayer({ y }, "Move Y", false)} />
            <Scrubber label="Width" value={Number(layerObj.w || 120)} min={20} max={600} step={1} unit=" pt" onStart={snapshotUndo} onChange={(w) => patchLayer({ w }, "Resize W", false)} />
            <Scrubber label="Height" value={Number(layerObj.h || 60)} min={16} max={700} step={1} unit=" pt" onStart={snapshotUndo} onChange={(h) => patchLayer({ h }, "Resize H", false)} />
            <Scrubber label="Angle" value={Number(layerObj.angle || 0)} min={-180} max={180} step={1} unit="°" onStart={snapshotUndo} onChange={(angle) => patchLayer({ angle }, "Rotate", false)} />
            <Scrubber label="Scale X" value={Number(layerObj.scale || 1)} min={0.4} max={2} step={0.02} unit="×" onStart={snapshotUndo} onChange={(scale) => patchLayer({ scale }, "Scale", false)} />
            <Scrubber label="Text Pt" value={Number(layerObj.size || 11)} min={6} max={48} step={0.5} unit=" pt" onStart={snapshotUndo} onChange={(size) => patchLayer({ size }, "Text size", false)} />
            <Scrubber label="Border" value={Number(layerObj.border || 0)} min={0} max={8} step={0.25} unit=" pt" onStart={snapshotUndo} onChange={(border) => patchLayer({ border }, "Border", false)} />
            <Scrubber label="Opacity" value={Number(layerObj.opacity ?? 1)} min={0.05} max={1} step={0.05} onStart={snapshotUndo} onChange={(opacity) => patchLayer({ opacity }, "Opacity", false)} />
            <Scrubber label="Order" value={Number(layerObj.order || 0)} min={0} max={40} step={1} onStart={snapshotUndo} onChange={(order) => patchLayer({ order }, "Reading order", false)} />
          </div>

          <div className="row wrap-chips">
            {(
              [
                ["clip", "Clip"],
                ["exclude", "Wrap prose"],
                ["flex", "Flex width"],
                ["fitHeight", "Fit height"],
                ["optional", "Optional"],
              ] as const
            ).map(([flag, label]) => (
              <button
                key={flag}
                className={layerObj[flag] ? "active" : "outline"}
                onClick={() => patchLayer({ [flag]: !layerObj[flag] }, `Toggle ${label}`)}
              >
                {label}
              </button>
            ))}
          </div>

          {layerObj.text || layerObj.sourcePart ? (
            <>
              <SwatchPicker
                label="Text Ink"
                value={layerObj.textColor || layerObj.color || t.ink}
                onChange={(textColor) => patchLayer({ textColor }, "Container text color")}
              />
              <div className="row">
                <SwatchPicker
                  label="Box Fill"
                  value={layerObj.fill || "#ede7d9"}
                  onChange={(fill) => patchLayer({ fill }, "Container fill")}
                />
                {layerObj.fill && (
                  <button
                    className="ghost-sm"
                    title="Transparent background"
                    onClick={() => patchLayer({ fill: undefined }, "Clear container fill")}
                  >
                    Clear
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <SwatchPicker
                label="Fill"
                value={layerObj.fill || layerObj.color || "#ede7d9"}
                onChange={(color) => patchLayer({ color, fill: color }, "Container fill")}
              />
              <SwatchPicker
                label="Gradient"
                value={layerObj.gradient || layerObj.fill || layerObj.color || "#ede7d9"}
                onChange={(gradient) => patchLayer({ gradient }, "Container gradient")}
              />
            </>
          )}

          <small className="section-head">Nested Children ({(layerObj.children || []).length})</small>
          <div className="row">
            <button className="outline" onClick={() => addLayer("text", activePath, fromTemplate)}>
              <Type /> Child text
            </button>
            <button className="outline" onClick={() => addLayer("box", activePath, fromTemplate)}>
              <Square /> Child box
            </button>
          </div>
          {(layerObj.children || []).map((child: any) => (
            <div key={child.id} className="row layer-row">
              <button
                className="ghost-sm"
                onClick={() => {
                  const childPath = [...activePath, child.id];
                  setLayerPath(childPath);
                  setTarget({ owner: activeOwner, layer: child.id, page: target.page });
                }}
              >
                <CornerDownRight /> {child.text ? child.text.slice(0, 20) : child.sourcePart || "Child box"}
              </button>
              <button
                className="ghost-sm"
                onClick={() =>
                  patchDoc(
                    activeOwner,
                    { layers: removeLayerAtPath(writableLayers(fromTemplate), [...activePath, child.id]) },
                    "Remove child container",
                  )
                }
              >
                ×
              </button>
            </div>
          ))}

          <button
            className="outline"
            onClick={() => {
              patchDoc(
                activeOwner,
                { layers: removeLayerAtPath(writableLayers(fromTemplate), activePath) },
                "Remove container",
              );
              setLayerPath([]);
              setTarget(null);
            }}
          >
            Delete container
          </button>
        </div>
      );
    }
  }

  // ── 2. CONTEXTUAL NOTE INSPECTOR ─────────────────────────────────────────
  if (target?.note) {
    const noteId = target.note;
    const srcNote = (doc.notes || []).find((n: any) => n.id === noteId);
    const nSpec = design.notes?.[noteId] || {};
    const fallbacks: string[] = nSpec.fallbacks || ["margin", "overlay", "inline"];
    const patchNote = (patch: any, label = "Adjust note", pushUndo = true) =>
      patchDoc(activeOwner, { notes: { [noteId]: patch } }, label, pushUndo);

    return (
      <div className="panel-stack">
        <div className="row context-head">
          <button className="ghost-sm" onClick={() => setTarget(null)}>
            <ArrowLeft /> Work
          </button>
          <small>Historian Note · {noteId}</small>
        </div>

        {srcNote && <p className="note-excerpt">{srcNote.text.slice(0, 180)}</p>}

        <small className="section-head">Placement Mode</small>
        <div className="row wrap-chips">
          {(["inline", "margin", "overlay", "free", "facing", "foot", "end", "hidden"] as const).map(
            (mode) => (
              <button
                key={mode}
                className={(nSpec.mode || t.noteMode || "inline") === mode ? "active" : "outline"}
                onClick={() => {
                  const clearGeom =
                    mode === "margin" || mode === "overlay" || mode === "inline"
                      ? { width: null, x: null, y: null }
                      : {};
                  patchNote({ mode, ...clearGeom }, `Note ${mode}`);
                }}
              >
                {mode}
              </button>
            ),
          )}
        </div>

        <div className="row wrap-chips">
          <button
            className={nSpec.pinned ? "active" : "outline"}
            onClick={() => patchNote({ pinned: !nSpec.pinned }, "Toggle pin")}
          >
            Pinned
          </button>
          <button
            className={nSpec.split ? "active" : "outline"}
            onClick={() => patchNote({ split: !nSpec.split }, "Toggle split")}
          >
            Allow split
          </button>
          <button
            className={nSpec.leader ? "active" : "outline"}
            onClick={() => patchNote({ leader: !nSpec.leader }, "Toggle leader")}
          >
            Leader line
          </button>
          <button
            className={nSpec.exclude ? "active" : "outline"}
            onClick={() => patchNote({ exclude: !nSpec.exclude }, "Toggle exclusion")}
          >
            Wrap prose
          </button>
        </div>

        <div className="scrub-grid">
          <Scrubber label="Width" value={Number(nSpec.width || 160)} min={70} max={420} step={2} unit=" pt" onStart={snapshotUndo} onChange={(width) => patchNote({ width }, "Note width", false)} />
          <Scrubber label="Size" value={Number(nSpec.size || 9.3)} min={6.5} max={16} step={0.2} unit=" pt" onStart={snapshotUndo} onChange={(size) => patchNote({ size }, "Note size", false)} />
          <Scrubber label="Opacity" value={Number(nSpec.opacity ?? 1)} min={0.4} max={1} step={0.05} onStart={snapshotUndo} onChange={(opacity) => patchNote({ opacity }, "Note opacity", false)} />
          <Scrubber label="Clearance" value={Number(nSpec.clearance ?? 7)} min={0} max={28} step={1} unit=" pt" onStart={snapshotUndo} onChange={(clearance) => patchNote({ clearance }, "Clearance", false)} />
          {nSpec.mode === "free" && (
            <>
              <Scrubber label="X" value={Number(nSpec.x ?? t.margin)} min={10} max={500} step={1} unit=" pt" onStart={snapshotUndo} onChange={(x) => patchNote({ x }, "Note X", false)} />
              <Scrubber label="Y" value={Number(nSpec.y ?? 100)} min={20} max={700} step={1} unit=" pt" onStart={snapshotUndo} onChange={(y) => patchNote({ y }, "Note Y", false)} />
            </>
          )}
        </div>

        <small className="section-head">Fallback Order</small>
        <div className="row wrap-chips">
          {FALLBACK_MODES.map((fb) => {
            const idx = fallbacks.indexOf(fb);
            return (
              <button
                key={fb}
                className={idx >= 0 ? "active" : "outline"}
                onClick={() => {
                  const next = idx >= 0 ? fallbacks.filter((x) => x !== fb) : [...fallbacks, fb];
                  patchNote({ fallbacks: next }, "Note fallbacks");
                }}
              >
                {idx >= 0 ? `${idx + 1}. ` : "+ "}
                {fb}
              </button>
            );
          })}
        </div>

        <small className="section-head">Source Anchor</small>
        <select
          aria-label="Anchor passage"
          value={nSpec.anchorPart || srcNote?.part || srcNote?.part_id || ""}
          onChange={(e) =>
            patchNote({ anchorPart: e.target.value || null }, "Rebind note anchor")
          }
        >
          <option value="">Auto-match anchor quote</option>
          {(doc.parts || []).map((pt: any, i: number) => (
            <option key={pt.id} value={pt.id}>
              ¶{i + 1}: {pt.body.slice(0, 38)}
            </option>
          ))}
        </select>
        <button
          className="outline"
          onClick={() => {
            try {
              const bound = bindDocument(doc, draft);
              const unresolved = [
                ...(bound.notes || [])
                  .filter((n: any) => n.unresolved)
                  .map((n: any) => ({
                    binding: n.id,
                    reason: n.unresolved,
                    candidates: suggestions(doc, n),
                  })),
                ...(bound.slots || [])
                  .filter((sl: any) => sl.unresolved)
                  .map((sl: any) => ({
                    binding: sl.id,
                    reason: sl.unresolved,
                    candidates: suggestions(doc, sl),
                  })),
              ];
              setBindingRepair(unresolved);
            } catch (err: any) {
              setToast(err.message || String(err));
            }
          }}
        >
          Inspect anchor candidates
        </button>
        {bindingRepair && (
          <div className="repair-list">
            {bindingRepair.length === 0 ? (
              <small>All bindings resolved cleanly.</small>
            ) : (
              bindingRepair.map((u: any, i: number) => (
                <div key={i} className="repair-item">
                  <small>
                    {u.binding} ({u.reason})
                  </small>
                  {(u.candidates || []).slice(0, 3).map((c: any) => (
                    <button
                      key={c.part}
                      className="ghost-sm"
                      onClick={() => patchNote({ anchorPart: c.part }, "Repair anchor")}
                    >
                      Bind to {c.part}: {c.excerpt?.slice(0, 26)}
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
        )}

        <SwatchPicker
          label="Note Paper"
          value={nSpec.paper || "#ede7d9"}
          onChange={(paper) => patchNote({ paper }, "Note background")}
        />
        <SwatchPicker
          label="Note Ink"
          value={nSpec.color || t.ink}
          onChange={(color) => patchNote({ color }, "Note ink")}
        />
      </div>
    );
  }

  // ── 3. CONTEXTUAL TEXT PASSAGE & CHARACTER INSPECTOR ─────────────────────
  if (target?.part && !target.slot) {
    const partId = target.part;
    const srcPart = (doc.parts || []).find((pt: any) => pt.id === partId);
    const pStyle = design.parts?.[partId] || {};
    const paragraphStylesMap = t.paragraphStyles || draft.settings?.paragraphStyles || {};
    const namedParagraphStyles = Object.keys(paragraphStylesMap);
    const activeStyleName = pStyle.style || srcPart?.style || "";
    const namedStyle = activeStyleName ? paragraphStylesMap[activeStyleName] || {} : {};
    const mergedFeatures =
      namedStyle.features || pStyle.features
        ? { ...(namedStyle.features || {}), ...(pStyle.features || {}) }
        : undefined;
    const mergedAxes =
      namedStyle.axes || pStyle.axes
        ? { ...(namedStyle.axes || {}), ...(pStyle.axes || {}) }
        : undefined;
    const resolvedPartStyle = {
      ...namedStyle,
      ...pStyle,
      ...(mergedFeatures ? { features: mergedFeatures } : {}),
      ...(mergedAxes ? { axes: mergedAxes } : {}),
    };
    const patchPart = (patch: any, label = "Style passage", pushUndo = true) =>
      patchDoc(activeOwner, { parts: { [partId]: patch } }, label, pushUndo);
    const chars = srcPart ? graphemes(displayText(srcPart.body)) : [];
    const safeCharIdx = Math.min(Math.max(0, charIdx), Math.max(0, chars.length - 1));
    const letterOverride = pStyle.letters?.[safeCharIdx] || {};

    const maxWinStart = Math.max(0, chars.length - GRAPHEME_WINDOW);
    const winStart = Math.max(
      0,
      Math.min(maxWinStart, safeCharIdx - Math.floor(GRAPHEME_WINDOW / 2)),
    );
    const winEnd = Math.min(chars.length, winStart + GRAPHEME_WINDOW);
    const visibleChars = chars.slice(winStart, winEnd);

    const clusterCount = Number(target?.count || 1);
    const hasLigatureCluster = clusterCount > 1;
    const clusterStart = Math.min(
      Math.max(0, target?.letter ?? safeCharIdx),
      Math.max(0, chars.length - 1),
    );
    const clusterEnd = Math.min(chars.length, clusterStart + clusterCount);
    const clusterText = chars.slice(clusterStart, clusterEnd).join("");
    const ligaDisabled = resolvedPartStyle.features?.liga === false;
    const curLanguage = resolvedPartStyle.language ?? t.language ?? "en-US";
    const curTabs: number[] = Array.isArray(resolvedPartStyle.tabs) ? resolvedPartStyle.tabs : [];

    const patchLetter = (patch: any, label: string, pushUndo = true) => {
      if (
        editCluster &&
        hasLigatureCluster &&
        safeCharIdx >= clusterStart &&
        safeCharIdx < clusterEnd
      ) {
        const batch: Record<number, any> = {};
        for (let i = clusterStart; i < clusterEnd; i++) {
          batch[i] = patch;
        }
        patchPart({ letters: batch }, `${label} (cluster)`, pushUndo);
      } else {
        patchPart({ letters: { [safeCharIdx]: patch } }, label, pushUndo);
      }
    };

    const saveNamedParagraphStyle = () => {
      const name = newStyleName.trim();
      if (!name) return;
      const def: Record<string, any> = {};
      for (const k of PARAGRAPH_STYLE_KEYS) {
        if (resolvedPartStyle[k] !== undefined) def[k] = structuredClone(resolvedPartStyle[k]);
      }
      if (!Object.keys(def).length) {
        def.size = t.size;
        def.leading = t.leading;
        def.align = t.align;
      }
      patchSettings({ paragraphStyles: { [name]: def } }, `Define paragraph style ${name}`);
      patchPart({ style: name }, `Apply paragraph style ${name}`);
      setNewStyleName("");
      setSaveStyleOpen(false);
      setToast(`Saved paragraph style "${name}"`);
    };

    return (
      <div className="panel-stack">
        <div className="row context-head">
          <button className="ghost-sm" onClick={() => setTarget(null)}>
            <ArrowLeft /> Work
          </button>
          <small>Passage · {partId}</small>
        </div>

        <small className="section-head">Paragraph Style</small>
        <div className="row">
          <select
            aria-label="Paragraph style"
            value={activeStyleName}
            onChange={(e) =>
              patchPart({ style: e.target.value || null }, "Apply paragraph style")
            }
          >
            <option value="">Direct styling</option>
            {namedParagraphStyles.map((stName) => (
              <option key={stName} value={stName}>
                {stName}
              </option>
            ))}
          </select>
          <button
            className="outline"
            onClick={() => setSaveStyleOpen(!saveStyleOpen)}
          >
            Save as style
          </button>
        </div>
        {saveStyleOpen && (
          <div className="row">
            <input
              placeholder="Named style…"
              value={newStyleName}
              onChange={(e) => setNewStyleName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newStyleName.trim()) saveNamedParagraphStyle();
              }}
            />
            <button
              className="primary"
              disabled={!newStyleName.trim()}
              onClick={saveNamedParagraphStyle}
            >
              Save
            </button>
          </div>
        )}

        <small className="section-head">Paragraph Typography</small>
        <div className="scrub-grid">
          <Scrubber label="Size" value={Number(resolvedPartStyle.size ?? t.size)} min={6.5} max={42} step={0.2} unit=" pt" onStart={snapshotUndo} onChange={(size) => patchPart({ size }, "Passage size", false)} />
          <Scrubber label="Leading" value={Number(resolvedPartStyle.leading ?? t.leading)} min={1.0} max={2.6} step={0.05} unit="×" onStart={snapshotUndo} onChange={(leading) => patchPart({ leading }, "Passage leading", false)} />
          <Scrubber label="Tracking" value={Number(resolvedPartStyle.tracking ?? 0)} min={-2} max={8} step={0.1} unit=" pt" onStart={snapshotUndo} onChange={(tracking) => patchPart({ tracking }, "Tracking", false)} />
          <Scrubber label="Before" value={Number(resolvedPartStyle.before ?? 0)} min={0} max={72} step={1} unit=" pt" onStart={snapshotUndo} onChange={(before) => patchPart({ before }, "Space before", false)} />
          <Scrubber label="After" value={Number(resolvedPartStyle.after ?? 0)} min={0} max={72} step={1} unit=" pt" onStart={snapshotUndo} onChange={(after) => patchPart({ after }, "Space after", false)} />
          <Scrubber label="Indent" value={Number(resolvedPartStyle.indent ?? t.indent ?? 0)} min={0} max={60} step={1} unit=" pt" onStart={snapshotUndo} onChange={(indent) => patchPart({ indent }, "Indent", false)} />
          <Scrubber label="Hanging" value={Number(resolvedPartStyle.hanging ?? 0)} min={0} max={60} step={1} unit=" pt" onStart={snapshotUndo} onChange={(hanging) => patchPart({ hanging }, "Hanging indent", false)} />
          <Scrubber label="Drop Cap" value={Number(resolvedPartStyle.dropLines ?? 0)} min={0} max={5} step={1} onStart={snapshotUndo} onChange={(dropLines) => patchPart({ dropLines }, "Drop cap", false)} />
          <Scrubber
            label="Tab Stop"
            value={Number(curTabs[0] ?? 0)}
            min={0}
            max={400}
            step={2}
            unit=" pt"
            onStart={snapshotUndo}
            onChange={(val) => {
              if (val <= 0 && curTabs.length <= 1) {
                patchPart({ tabs: null }, "Clear tab stop", false);
              } else {
                const next = curTabs.length ? [...curTabs] : [val];
                next[0] = val;
                patchPart({ tabs: next }, "Tab stop", false);
              }
            }}
          />
        </div>

        <Segmented
          value={resolvedPartStyle.align || t.align || "left"}
          onChange={(align) => patchPart({ align }, `Align ${align}`)}
          options={[
            { value: "left", label: "Left", icon: <AlignLeft /> },
            { value: "justify", label: "Justify", icon: <AlignJustify /> },
            { value: "center", label: "Center", icon: <AlignCenter /> },
            { value: "right", label: "Right", icon: <AlignRight /> },
          ]}
        />

        <small className="section-head">Last Line Alignment</small>
        <Segmented
          value={resolvedPartStyle.lastAlign || ""}
          source={pStyle.lastAlign ? "Work" : undefined}
          onReset={() => patchPart({ lastAlign: null }, "Reset last line alignment")}
          onChange={(val) =>
            patchPart(
              { lastAlign: val || null },
              val ? `Last line ${val}` : "Reset last line alignment",
            )
          }
          options={[
            { value: "", label: "Auto" },
            { value: "left", label: "Left", icon: <AlignLeft /> },
            { value: "center", label: "Center", icon: <AlignCenter /> },
            { value: "right", label: "Right", icon: <AlignRight /> },
            { value: "justify", label: "Justify", icon: <AlignJustify /> },
          ]}
        />

        <div className="row wrap-chips">
          <button
            className={resolvedPartStyle.hyphenate ? "active" : "outline"}
            onClick={() => patchPart({ hyphenate: !resolvedPartStyle.hyphenate }, "Toggle hyphenate")}
          >
            Hyphenate
          </button>
          <button
            className={curLanguage === "en-US" ? "active" : "outline"}
            title="Toggle passage language (en-US / none)"
            onClick={() =>
              patchPart(
                { language: curLanguage === "en-US" ? "none" : "en-US" },
                curLanguage === "en-US" ? "Language none" : "Language en-US",
              )
            }
          >
            {curLanguage === "en-US" ? "en-US" : "none"}
          </button>
          <button
            className={resolvedPartStyle.keep ? "active" : "outline"}
            onClick={() => patchPart({ keep: !resolvedPartStyle.keep }, "Toggle keep")}
          >
            Keep together
          </button>
          <button
            className={resolvedPartStyle.breakBefore ? "active" : "outline"}
            onClick={() => patchPart({ breakBefore: !resolvedPartStyle.breakBefore }, "Toggle break before")}
          >
            Page break before
          </button>
        </div>

        {hasLigatureCluster && (
          <div className="warn-line" style={{ flexDirection: "column", alignItems: "stretch" }}>
            <span>
              Ligature cluster &ldquo;{clusterText}&rdquo; ({clusterCount} graphemes)
            </span>
            <div className="row wrap-chips">
              <button
                className={ligaDisabled ? "active" : "outline"}
                onClick={() =>
                  patchPart(
                    { features: { liga: ligaDisabled ? true : false } },
                    ligaDisabled ? "Enable ligatures" : "Disable ligatures",
                  )
                }
              >
                {ligaDisabled ? "Enable liga" : "Disable liga"}
              </button>
              <button
                className={editCluster ? "active" : "outline"}
                onClick={() => {
                  const next = !editCluster;
                  setEditCluster(next);
                  if (next) setShowOpenType(true);
                }}
              >
                {editCluster ? "Editing cluster" : "Edit as cluster"}
              </button>
            </div>
          </div>
        )}

        <button className="outline" onClick={() => setShowOpenType(!showOpenType)}>
          <Sparkles /> {showOpenType ? "Hide" : "Show"} OpenType, Axes &amp; Graphemes
        </button>

        {showOpenType && (
          <div className="ot-panel">
            <small className="section-head">OpenType Features</small>
            <div className="row wrap-chips">
              {OT_FEATURES.map((tag) => {
                const on = !!resolvedPartStyle.features?.[tag];
                return (
                  <button
                    key={tag}
                    className={on ? "active" : "outline"}
                    onClick={() =>
                      patchPart({ features: { [tag]: !on } }, `Toggle ${tag}`)
                    }
                  >
                    {tag}
                  </button>
                );
              })}
            </div>

            {Object.keys(fontMeta.axes || {}).length > 0 && (
              <>
                <small className="section-head">Variable Axes</small>
                <div className="scrub-grid">
                  {Object.entries(fontMeta.axes).map(([tag, ax]: [string, any]) => (
                    <Scrubber
                      key={tag}
                      label={tag}
                      value={Number(resolvedPartStyle.axes?.[tag] ?? ax.default ?? ax.min)}
                      min={Number(ax.min ?? 0)}
                      max={Number(ax.max ?? 1000)}
                      step={1}
                      onStart={snapshotUndo}
                      onChange={(val) =>
                        patchPart({ axes: { [tag]: val } }, `Axis ${tag}`, false)
                      }
                    />
                  ))}
                </div>
              </>
            )}

            {chars.length > 0 && (
              <>
                <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                  <small className="section-head" style={{ margin: 0 }}>
                    Grapheme #{safeCharIdx + 1}/{chars.length}: &ldquo;{chars[safeCharIdx]}&rdquo;
                  </small>
                  {chars.length > GRAPHEME_WINDOW && (
                    <div className="row" style={{ gap: 4 }}>
                      <button
                        className="ghost-sm"
                        title="Previous 48 graphemes"
                        aria-label="Previous graphemes"
                        disabled={winStart <= 0}
                        onClick={() => setCharIdx(Math.max(0, safeCharIdx - GRAPHEME_WINDOW))}
                      >
                        <ChevronLeft />
                      </button>
                      <small>
                        {winStart + 1}–{winEnd}
                      </small>
                      <button
                        className="ghost-sm"
                        title="Next 48 graphemes"
                        aria-label="Next graphemes"
                        disabled={winEnd >= chars.length}
                        onClick={() =>
                          setCharIdx(Math.min(chars.length - 1, safeCharIdx + GRAPHEME_WINDOW))
                        }
                      >
                        <ChevronRight />
                      </button>
                    </div>
                  )}
                </div>
                <div className="grapheme-strip">
                  {visibleChars.map((ch, offset) => {
                    const idx = winStart + offset;
                    const inActiveCluster =
                      editCluster &&
                      hasLigatureCluster &&
                      idx >= clusterStart &&
                      idx < clusterEnd;
                    return (
                      <button
                        key={idx}
                        className={idx === safeCharIdx || inActiveCluster ? "active" : ""}
                        onClick={() => setCharIdx(idx)}
                      >
                        {ch === " " ? "·" : ch}
                      </button>
                    );
                  })}
                </div>
                <div className="scrub-grid">
                  <Scrubber
                    label="Char Pt"
                    value={Number(letterOverride.size ?? resolvedPartStyle.size ?? t.size)}
                    min={6}
                    max={72}
                    step={0.5}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(size) => patchLetter({ size }, "Char size", false)}
                  />
                  <Scrubber
                    label="Kern"
                    value={Number(letterOverride.kern ?? 0)}
                    min={-12}
                    max={12}
                    step={0.2}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(kern) => patchLetter({ kern }, "Char kern", false)}
                  />
                  <Scrubber
                    label="Raise"
                    value={Number(letterOverride.raise ?? 0)}
                    min={-12}
                    max={20}
                    step={0.5}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(raise) => patchLetter({ raise }, "Baseline shift", false)}
                  />
                  <Scrubber
                    label="Scale"
                    value={Number(letterOverride.scale ?? 1)}
                    min={0.5}
                    max={2}
                    step={0.05}
                    unit="×"
                    onStart={snapshotUndo}
                    onChange={(scale) => patchLetter({ scale }, "Char scale", false)}
                  />
                  <Scrubber
                    label="Angle"
                    value={Number(letterOverride.angle ?? 0)}
                    min={-45}
                    max={45}
                    step={1}
                    unit="°"
                    onStart={snapshotUndo}
                    onChange={(angle) => patchLetter({ angle }, "Char angle", false)}
                  />
                  <Scrubber
                    label="Outline"
                    value={Number(letterOverride.outline ?? 0)}
                    min={0}
                    max={3}
                    step={0.2}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(outline) => patchLetter({ outline }, "Char outline", false)}
                  />
                </div>
                <SwatchPicker
                  label="Char Ink"
                  value={letterOverride.color || resolvedPartStyle.color || t.ink}
                  source={letterOverride.color ? "Work" : undefined}
                  onReset={() => patchLetter({ color: null }, "Reset char ink")}
                  onChange={(color) => patchLetter({ color }, "Char ink")}
                />
                <div className="row">
                  <select
                    aria-label="Grapheme typeface"
                    value={letterOverride.font ?? ""}
                    onChange={(e) =>
                      patchLetter(
                        { font: e.target.value === "" ? null : Number(e.target.value) },
                        "Char typeface",
                      )
                    }
                  >
                    <option value="">Inherit passage typeface</option>
                    {allFonts.map((fontName, i) => (
                      <option key={fontName} value={i}>
                        {fontName.replace(/\.(ttf|otf)$/i, "").replace(/_/g, " ")}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
          </div>
        )}

        <small className="section-head">Cross-References &amp; Index Terms</small>
        <div className="row">
          <select
            aria-label="Add cross-reference destination"
            value={newRefDoc}
            onChange={(e) => setNewRefDoc(e.target.value)}
          >
            <option value="">Reference another work…</option>
            {allDocs
              .filter((d) => d.id !== activeOwner)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
          </select>
          <button
            className="outline"
            disabled={!newRefDoc}
            onClick={() => {
              const refs = [...(pStyle.references || []), { id: newRefDoc }];
              patchPart({ references: refs }, "Add cross-reference");
              setNewRefDoc("");
            }}
          >
            Add
          </button>
        </div>
        {(pStyle.references || []).map((r: any, idx: number) => (
          <div key={idx} className="row layer-row">
            <span>→ {book.docs?.[r.id]?.title || r.id}</span>
            <button
              className="ghost-sm"
              onClick={() =>
                patchPart(
                  { references: (pStyle.references || []).filter((_: any, j: number) => j !== idx) },
                  "Remove reference",
                )
              }
            >
              ×
            </button>
          </div>
        ))}

        <div className="row">
          <input
            placeholder="Add index term…"
            value={newIdxTerm}
            onChange={(e) => setNewIdxTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && newIdxTerm.trim()) {
                patchPart(
                  { indexTerms: [...(pStyle.indexTerms || []), newIdxTerm.trim()] },
                  "Add index term",
                );
                setNewIdxTerm("");
              }
            }}
          />
          <button
            className="outline"
            disabled={!newIdxTerm.trim()}
            onClick={() => {
              patchPart(
                { indexTerms: [...(pStyle.indexTerms || []), newIdxTerm.trim()] },
                "Add index term",
              );
              setNewIdxTerm("");
            }}
          >
            +
          </button>
        </div>
        <div className="row wrap-chips">
          {(pStyle.indexTerms || []).map((term: string) => (
            <button
              key={term}
              className="outline"
              onClick={() =>
                patchPart(
                  { indexTerms: (pStyle.indexTerms || []).filter((x: string) => x !== term) },
                  "Remove index term",
                )
              }
            >
              {term} ×
            </button>
          ))}
        </div>
      </div>
    );
  }

  // ── 4. DEFAULT WORK / PAGE INSPECTOR ─────────────────────────────────────
  const actualFirst = inventory?.[activeOwner]?.firstFolio || activePage?.folio || 1;
  const actualPages = inventory?.[activeOwner]?.pages || t.extent || 2;
  const backgroundOptions =
    t.background && !bgAssets.includes(t.background)
      ? [t.background, ...bgAssets]
      : bgAssets;

  return (
    <div className="panel-stack">
      <div className="row">
        <Segmented
          value={design.review || "Draft"}
          onChange={(review) => patchDoc(activeOwner, { review }, `Mark ${review}`)}
          options={[
            { value: "Draft", label: "Draft" },
            { value: "Designed", label: "Designed" },
            { value: "Reviewed", label: "Reviewed" },
            { value: "Approved", label: "Approved" },
          ]}
        />
        <button
          className={design.locked ? "primary" : "outline"}
          title={design.locked ? "Unlock work" : "Lock work design"}
          onClick={() => patchDoc(activeOwner, { locked: !design.locked }, "Toggle lock")}
        >
          {design.locked ? <Lock /> : <Unlock />}
        </button>
      </div>

      <small className="section-head">Template &amp; Form</small>
      <div className="row">
        <select
          aria-label="Work template"
          value={design.template || ""}
          onChange={(e) =>
            patchDoc(activeOwner, { template: e.target.value || null }, "Apply template")
          }
        >
          <option value="">Kind default ({doc.kind})</option>
          {namedTemplates.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <button className="outline" onClick={() => setPromoteOpen(!promoteOpen)}>
          Promote
        </button>
        {namedTemplates.length > 1 && (
          <button
            className="outline"
            title="Score all named templates locally"
            onClick={() => {
              try {
                const baseline = compose({ ...doc, firstFolio: actualFirst }, draft);
                const scored = namedTemplates
                  .map((name) => {
                    const trialState = {
                      ...draft,
                      design: {
                        ...draft.design,
                        [activeOwner]: { ...(draft.design?.[activeOwner] || {}), template: name },
                      },
                    };
                    const pages = compose({ ...doc, firstFolio: actualFirst }, trialState);
                    const issues = pages.flatMap((pg) => pg.issues || []);
                    const pageDelta = pages.length - baseline.length;
                    const score = 100 - issues.length * 14 - Math.abs(pageDelta) * 5;
                    return {
                      name,
                      score,
                      pageDelta,
                      folios: pages.map((_, idx) => actualFirst + idx),
                      issues,
                    };
                  })
                  .sort((a, b) => b.score - a.score);
                setRankings(scored);
              } catch (err: any) {
                setToast(err.message || String(err));
              }
            }}
          >
            Rank
          </button>
        )}
      </div>
      {rankings && (
        <div className="repair-list">
          <div className="row">
            <small>Template Ranking</small>
            <button className="ghost-sm" onClick={() => setRankings(null)}>
              ×
            </button>
          </div>
          {rankings.map((r: any) => (
            <button
              key={r.name}
              className="impact-row"
              onClick={() => patchDoc(activeOwner, { template: r.name }, `Apply ${r.name}`)}
            >
              <strong>
                {r.name} · score {Number(r.score).toFixed(1)}
              </strong>
              <small>
                {r.folios?.length || 0} pp · delta {r.pageDelta >= 0 ? "+" : ""}
                {r.pageDelta} · {r.issues?.length || 0} issues
              </small>
            </button>
          ))}
        </div>
      )}
      {promoteOpen && (
        <div className="row">
          <input
            placeholder="New template name…"
            value={newTplName}
            onChange={(e) => setNewTplName(e.target.value)}
          />
          <button
            className="primary"
            disabled={!newTplName.trim()}
            onClick={() => {
              const name = newTplName.trim();
              const tplBody: any = {
                font: t.font,
                size: t.size,
                leading: t.leading,
                align: t.align,
                margin: t.margin,
                columns: t.columns,
                wrap: t.wrap,
                ...(effectiveLayers.length ? { layers: promote(effectiveLayers, doc) } : {}),
              };
              patchTemplates({ [name]: tplBody }, `Define template ${name}`);
              patchDoc(activeOwner, { template: name }, `Apply template ${name}`);
              setNewTplName("");
              setPromoteOpen(false);
              setToast(`Promoted template "${name}"`);
            }}
          >
            Save
          </button>
        </div>
      )}

      <Segmented
        value={(t.form ?? doc.form) || "prose"}
        source={src.form}
        onReset={() => patchDoc(activeOwner, { form: null }, "Reset form")}
        onChange={(form) => patchDoc(activeOwner, { form }, `Form ${form}`)}
        options={[
          { value: "prose", label: "Prose" },
          { value: "verse", label: "Verse" },
          { value: "notice", label: "Notice" },
        ]}
      />

      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <small className="section-head" style={{ margin: 0 }}>
          Typography
          {src.font && src.font !== "Default" && (
            <i className="origin-dot" title={`Inherited from ${src.font}`} style={{ marginLeft: 5 }}>
              {src.font[0]}
            </i>
          )}
        </small>
        {src.font === "Work" && (
          <button
            className="ghost-sm"
            title="Reset typeface to inherited"
            onClick={() => patchDoc(activeOwner, { font: null }, "Reset typeface")}
          >
            <RotateCcw /> Reset
          </button>
        )}
      </div>
      <div className="font-pills">
        {allFonts.map((fontName, i) => (
          <button
            key={fontName}
            className={t.font === i ? "active" : ""}
            onClick={() => patchDoc(activeOwner, { font: i }, "Select typeface")}
          >
            {fontName.replace(/\.(ttf|otf)$/i, "").replace(/_/g, " ")}
          </button>
        ))}
      </div>

      <button className="outline" onClick={() => setShowFonts(!showFonts)}>
        <FileType /> {showFonts ? "Hide" : "Font Manager, Specimen & Rights"}
      </button>

      {showFonts && (
        <div className="ot-panel">
          <label className="upload-btn">
            <Upload /> Upload OTF / TTF font
            <input type="file" accept=".ttf,.otf" hidden onChange={handleFontUpload} />
          </label>
          <div className="row">
            <input
              value={specimenText}
              onChange={(e) => setSpecimenText(e.target.value)}
              placeholder="Specimen string…"
            />
            <button className="outline" onClick={runSpecimen}>
              Test
            </button>
          </div>
          {specimenRes && (
            <div className="specimen-box">
              <small>
                Active: {specimenRes.faces?.[specimenRes.index]?.name} ·{" "}
                {specimenRes.missing?.length
                  ? `${specimenRes.missing.length} missing glyphs`
                  : "All glyphs present"}
              </small>
              <div className="specimen-sample">{specimenText}</div>
            </div>
          )}
          {(draft.fonts || []).map((fn: string) => {
            const rights = draft.settings?.fontRights?.[fn] || {};
            return (
              <div key={fn} className="font-rights-row">
                <small>{fn}</small>
                <div className="row wrap-chips">
                  {(["preview", "production", "redistribute"] as const).map((r) => (
                    <button
                      key={r}
                      className={rights[r] ? "active" : "outline"}
                      onClick={() =>
                        patchSettings(
                          { fontRights: { [fn]: { [r]: !rights[r] } } },
                          `Font right ${r}`,
                        )
                      }
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="scrub-grid">
        <Scrubber label="Size" value={Number(t.size)} min={7} max={36} step={0.2} unit=" pt" source={src.size} onStart={snapshotUndo} onChange={(size) => patchDoc(activeOwner, { size }, "Type size", false)} onReset={() => patchDoc(activeOwner, { size: null }, "Reset size")} />
        <Scrubber label="Leading" value={Number(t.leading)} min={1.05} max={2.6} step={0.05} unit="×" source={src.leading} onStart={snapshotUndo} onChange={(leading) => patchDoc(activeOwner, { leading }, "Leading", false)} onReset={() => patchDoc(activeOwner, { leading: null }, "Reset leading")} />
        <Scrubber label="Title" value={Number(t.titleSize || (doc.structure === "flow" ? 34 : 25))} min={12} max={64} step={1} unit=" pt" source={src.titleSize} onStart={snapshotUndo} onChange={(titleSize) => patchDoc(activeOwner, { titleSize }, "Title size", false)} onReset={() => patchDoc(activeOwner, { titleSize: null }, "Reset title size")} />
        <Scrubber label="Gap" value={Number(t.gap)} min={0} max={2.5} step={0.05} unit=" em" source={src.gap} onStart={snapshotUndo} onChange={(gap) => patchDoc(activeOwner, { gap }, "Paragraph gap", false)} onReset={() => patchDoc(activeOwner, { gap: null }, "Reset gap")} />
        <Scrubber label="Indent" value={Number(t.indent || 0)} min={0} max={48} step={1} unit=" pt" source={src.indent} onStart={snapshotUndo} onChange={(indent) => patchDoc(activeOwner, { indent }, "First-line indent", false)} onReset={() => patchDoc(activeOwner, { indent: null }, "Reset indent")} />
        <Scrubber label="Grid" value={Number(t.grid || 0)} min={0} max={32} step={0.5} unit=" pt" source={src.grid} onStart={snapshotUndo} onChange={(grid) => patchDoc(activeOwner, { grid }, "Baseline grid", false)} onReset={() => patchDoc(activeOwner, { grid: null }, "Reset grid")} />
      </div>

      <Segmented
        value={t.align || "left"}
        source={src.align}
        onReset={() => patchDoc(activeOwner, { align: null }, "Reset alignment")}
        onChange={(align) => patchDoc(activeOwner, { align }, `Align ${align}`)}
        options={[
          { value: "left", label: "Left", icon: <AlignLeft /> },
          { value: "justify", label: "Justify", icon: <AlignJustify /> },
          { value: "center", label: "Center", icon: <AlignCenter /> },
          { value: "right", label: "Right", icon: <AlignRight /> },
        ]}
      />

      <small className="section-head">Custom Templates, Headers &amp; Backgrounds</small>
      <div className="ot-panel">
        <div className="row">
          <select
            aria-label="Custom background"
            value={design.backgroundTemplate || ""}
            onChange={(e) =>
              patchDoc(
                activeOwner,
                { backgroundTemplate: e.target.value || null },
                "Apply custom background",
              )
            }
          >
            <option value="">
              Background: {t.backgroundTemplate ? `Inherited (${t.backgroundTemplate})` : "None"}
            </option>
            {Object.keys(draft.settings?.backgrounds || {}).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <button
            className="outline"
            title="Create or edit custom backgrounds"
            onClick={() => openTemplates("backgrounds")}
          >
            Create
          </button>
        </div>

        <div className="row">
          <select
            aria-label="Custom chapter header"
            value={design.chapterHeaderTemplate || ""}
            onChange={(e) =>
              patchDoc(
                activeOwner,
                { chapterHeaderTemplate: e.target.value || null },
                "Apply custom chapter header",
              )
            }
          >
            <option value="">
              Chapter Header:{" "}
              {t.chapterHeaderTemplate ? `Inherited (${t.chapterHeaderTemplate})` : "Default"}
            </option>
            {Object.keys(draft.settings?.chapterHeaders || {}).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <button
            className="outline"
            title="Create or edit custom chapter headers"
            onClick={() => openTemplates("chapterHeaders")}
          >
            Create
          </button>
        </div>

        <div className="row">
          <select
            aria-label="Custom running header"
            value={design.runningHeaderTemplate || ""}
            onChange={(e) =>
              patchDoc(
                activeOwner,
                { runningHeaderTemplate: e.target.value || null },
                "Apply custom running header",
              )
            }
          >
            <option value="">
              Running Header:{" "}
              {t.runningHeaderTemplate ? `Inherited (${t.runningHeaderTemplate})` : "Default"}
            </option>
            {Object.keys(draft.settings?.runningHeaders || {}).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <button
            className="outline"
            title="Create or edit custom running headers & footers"
            onClick={() => openTemplates("running")}
          >
            Create
          </button>
        </div>

        <div className="row">
          <select
            aria-label="Custom running footer"
            value={design.runningFooterTemplate || ""}
            onChange={(e) =>
              patchDoc(
                activeOwner,
                { runningFooterTemplate: e.target.value || null },
                "Apply custom running footer",
              )
            }
          >
            <option value="">
              Running Footer:{" "}
              {t.runningFooterTemplate ? `Inherited (${t.runningFooterTemplate})` : "Default"}
            </option>
            {Object.keys(draft.settings?.runningFooters || {}).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <button
            className="outline"
            title="Create or edit custom running headers & footers"
            onClick={() => openTemplates("running")}
          >
            Create
          </button>
        </div>

        <Scrubber
          label="Title Drop"
          value={Number(t.titleOffsetY ?? t.chapterHeader?.offsetY ?? 0)}
          min={0}
          max={240}
          step={2}
          unit=" pt"
          source={src.titleOffsetY}
          onStart={snapshotUndo}
          onChange={(titleOffsetY) => patchDoc(activeOwner, { titleOffsetY }, "Title offset", false)}
          onReset={() => patchDoc(activeOwner, { titleOffsetY: null }, "Reset title offset")}
        />

        <button className="primary" onClick={() => openTemplates("templates")}>
          Open Templates &amp; Backgrounds Studio →
        </button>
      </div>

      <small className="section-head">Page, Flow &amp; Constraints</small>
      <Segmented
        value={t.start || "any"}
        source={src.start}
        onReset={() => patchDoc(activeOwner, { start: null }, "Reset start")}
        onChange={(start) => patchDoc(activeOwner, { start }, `Start ${start}`)}
        options={[
          { value: "any", label: "Fresh" },
          { value: "continuous", label: "Share" },
          { value: "recto", label: "Recto" },
          { value: "verso", label: "Verso" },
        ]}
      />
      {(doc.group_id || doc.group) && (() => {
        const secKey = doc.group_id || doc.group;
        const secStyle = draft.settings?.sectionStyles?.[secKey] || {};
        const isCombined = secStyle.start === "continuous";
        return (
          <div className="ot-panel">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <small>Section: <strong>{doc.group || secKey}</strong></small>
              <button
                className={isCombined ? "primary" : "outline"}
                title="Flow all works in this section together in print without merging them in Yarnomancy"
                onClick={() => {
                  if (isCombined) {
                    patchSettings(
                      { sectionStyles: { [secKey]: { start: null, sectionBreak: null, separation: null } } },
                      `Separate section ${secKey}`,
                    );
                  } else {
                    patchSettings(
                      {
                        sectionStyles: {
                          [secKey]: {
                            start: "continuous",
                            sectionBreak: "ornament",
                            separation: 14,
                          },
                        },
                      },
                      `Combine section ${secKey}`,
                    );
                  }
                }}
              >
                {isCombined ? "Combined ✓" : "Combine section"}
              </button>
            </div>
            {isCombined && (
              <>
                <small className="muted">Break between joined works (Yarnomancy stays separate)</small>
                <Segmented
                  value={secStyle.sectionBreak || t.sectionBreak || "ornament"}
                  onChange={(sectionBreak) =>
                    patchSettings(
                      { sectionStyles: { [secKey]: { sectionBreak } } },
                      `Section break ${sectionBreak}`,
                    )
                  }
                  options={[
                    { value: "none", label: "None" },
                    { value: "space", label: "Space" },
                    { value: "ornament", label: "Rule" },
                    { value: "compact", label: "Subhead" },
                    { value: "heading", label: "Full" },
                  ]}
                />
              </>
            )}
          </div>
        );
      })()}

      <div className="scrub-grid">
        <Scrubber label="Margin" value={Number(t.margin)} min={18} max={120} step={1} unit=" pt" source={src.margin} onStart={snapshotUndo} onChange={(margin) => patchDoc(activeOwner, { margin }, "Margin", false)} onReset={() => patchDoc(activeOwner, { margin: null }, "Reset margin")} />
        <Scrubber label="Columns" value={Number(t.columns || 1)} min={1} max={4} step={1} source={src.columns} onStart={snapshotUndo} onChange={(columns) => patchDoc(activeOwner, { columns }, "Columns", false)} onReset={() => patchDoc(activeOwner, { columns: null }, "Reset columns")} />
        <Scrubber label="Channel" value={Number(t.channel ?? 14)} min={4} max={48} step={1} unit=" pt" source={src.channel} onStart={snapshotUndo} onChange={(channel) => patchDoc(activeOwner, { channel }, "Column gap", false)} onReset={() => patchDoc(activeOwner, { channel: null }, "Reset column gap")} />
        <Scrubber label="Extent" value={Number(t.extent || 0)} min={0} max={24} step={1} unit=" pp" source={src.extent} onStart={snapshotUndo} onChange={(extent) => patchDoc(activeOwner, { extent: extent || null }, "Page budget", false)} />
        <Scrubber label="Min Pt" value={Number(t.minimumSize || 0)} min={0} max={18} step={0.5} unit=" pt" source={src.minimumSize} onStart={snapshotUndo} onChange={(minimumSize) => patchDoc(activeOwner, { minimumSize: minimumSize || null }, "Minimum type", false)} />
        <Scrubber label="Gap Pt" value={Number(t.separation ?? 18)} min={0} max={72} step={2} unit=" pt" source={src.separation} onStart={snapshotUndo} onChange={(separation) => patchDoc(activeOwner, { separation }, "Share gap", false)} />
        <Scrubber label="Bind Loss" value={Number(draft.settings?.bindingLoss ?? 24)} min={0} max={60} step={2} unit=" pt" onStart={snapshotUndo} onChange={(bindingLoss) => patchSettings({ bindingLoss }, "Binding loss overlay", false)} />
      </div>

      <div className="row">
        <input
          aria-label="Running head short title"
          placeholder={`Running head (${doc.title})`}
          value={design.shortTitle ?? ""}
          onChange={(e) => {
            if (!shortTitleSessionUndoRef.current) {
              snapshotUndo();
              shortTitleSessionUndoRef.current = true;
            }
            patchDoc(
              activeOwner,
              { shortTitle: e.target.value || null },
              "Running head title",
              false,
            );
          }}
          onBlur={() => {
            shortTitleSessionUndoRef.current = false;
          }}
        />
        {design.shortTitle && (
          <button
            className="ghost-sm"
            title="Reset short title"
            onClick={() => {
              shortTitleSessionUndoRef.current = false;
              patchDoc(activeOwner, { shortTitle: null }, "Reset short title");
            }}
          >
            <RotateCcw />
          </button>
        )}
      </div>

      <small className="section-head">Default Note Mode</small>
      <Segmented
        value={t.noteMode || "inline"}
        source={src.noteMode}
        onReset={() => patchDoc(activeOwner, { noteMode: null }, "Reset note mode")}
        onChange={(noteMode) => patchDoc(activeOwner, { noteMode }, `Default notes ${noteMode}`)}
        options={[
          { value: "inline", label: "Inline" },
          { value: "margin", label: "Margin" },
          { value: "overlay", label: "Overlay" },
          { value: "facing", label: "Facing" },
          { value: "foot", label: "Foot" },
          { value: "end", label: "End" },
          { value: "hidden", label: "Hide" },
        ]}
      />

      <div className="row wrap-chips">
        <button className={t.multiWrap ? "active" : "outline"} onClick={() => patchDoc(activeOwner, { multiWrap: !t.multiWrap }, "Toggle dual-side wrap")}>
          Dual-side wrap
        </button>
        <button className={t.suppressOpener ? "active" : "outline"} onClick={() => patchDoc(activeOwner, { suppressOpener: !t.suppressOpener }, "Toggle opener running head")}>
          Clean opener
        </button>
        <button className={t.keepTogether ? "active" : "outline"} onClick={() => patchDoc(activeOwner, { keepTogether: !t.keepTogether }, "Toggle keep together")}>
          Keep together
        </button>
        <button className={t.repeatHeading ? "active" : "outline"} onClick={() => patchDoc(activeOwner, { repeatHeading: !t.repeatHeading }, "Toggle repeat heading")}>
          Repeat head
        </button>
        <button className={t.printPaper ? "active" : "outline"} onClick={() => patchDoc(activeOwner, { printPaper: !t.printPaper }, "Toggle print paper flood")}>
          Print flood
        </button>
        <button
          className={design.geometryLock ? "active" : "outline"}
          onClick={() =>
            patchDoc(
              activeOwner,
              {
                geometryLock: design.geometryLock
                  ? null
                  : { first: actualFirst, pages: actualPages, allowPadding: true },
              },
              "Toggle locked spread",
            )
          }
        >
          Lock spread
        </button>
      </div>

      {design.geometryLock && (
        <div className="ot-panel">
          <div className="scrub-grid">
            <Scrubber
              label="First p."
              value={Number(design.geometryLock.first ?? actualFirst)}
              min={1}
              max={999}
              step={1}
              onStart={snapshotUndo}
              onChange={(first) =>
                patchDoc(
                  activeOwner,
                  { geometryLock: { ...design.geometryLock, first } },
                  "Lock first page",
                  false,
                )
              }
            />
            <Scrubber
              label="Pages"
              value={Number(design.geometryLock.pages ?? actualPages)}
              min={1}
              max={64}
              step={1}
              unit=" pp"
              onStart={snapshotUndo}
              onChange={(pages) =>
                patchDoc(
                  activeOwner,
                  { geometryLock: { ...design.geometryLock, pages } },
                  "Lock page count",
                  false,
                )
              }
            />
          </div>
          <div className="row wrap-chips">
            <button
              className={design.geometryLock.allowPadding ? "active" : "outline"}
              onClick={() =>
                patchDoc(
                  activeOwner,
                  {
                    geometryLock: {
                      ...design.geometryLock,
                      allowPadding: !design.geometryLock.allowPadding,
                    },
                  },
                  "Toggle lock padding",
                )
              }
            >
              Allow padding
            </button>
          </div>
        </div>
      )}

      <small className="section-head">Ink &amp; Stock</small>
      <SwatchPicker label="Ink" value={t.ink} source={src.ink} onReset={() => patchDoc(activeOwner, { ink: null }, "Reset ink")} onChange={(ink) => patchDoc(activeOwner, { ink }, "Ink color")} />
      <SwatchPicker label="Accent" value={t.accent} source={src.accent} onReset={() => patchDoc(activeOwner, { accent: null }, "Reset accent")} onChange={(accent) => patchDoc(activeOwner, { accent }, "Accent color")} />
      <SwatchPicker label="Paper" value={t.paper} source={src.paper} onReset={() => patchDoc(activeOwner, { paper: null }, "Reset paper")} onChange={(paper) => patchDoc(activeOwner, { paper }, "Paper tint")} />
      <div className="row">
        <select
          aria-label="Page background image"
          value={t.background || ""}
          onChange={(e) =>
            patchDoc(
              activeOwner,
              { background: e.target.value || null },
              e.target.value ? "Set background asset" : "Clear background",
            )
          }
        >
          <option value="">No background image</option>
          {backgroundOptions.map((a) => (
            <option key={a} value={a}>
              {a.split("/").pop() || a}
            </option>
          ))}
        </select>
        {t.background && (
          <button
            className="outline"
            onClick={() =>
              patchDoc(
                activeOwner,
                { background: src.background === "Work" ? null : "" },
                "Clear background",
              )
            }
          >
            Clear
          </button>
        )}
        {!t.background && design.background === "" && (
          <button
            className="ghost-sm"
            title="Restore inherited background"
            onClick={() => patchDoc(activeOwner, { background: null }, "Reset background")}
          >
            <RotateCcw />
          </button>
        )}
      </div>

      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <small className="section-head" style={{ margin: 0 }}>
          Containers
          {!ownLayers && templateLayers.length > 0 && (
            <i className="origin-dot" title="Inherited from template" style={{ marginLeft: 5 }}>
              T
            </i>
          )}
        </small>
        {src.layers === "Work" && (
          <button
            className="ghost-sm"
            title="Reset containers to inherited"
            onClick={() => patchDoc(activeOwner, { layers: null }, "Reset containers")}
          >
            <RotateCcw /> Reset
          </button>
        )}
      </div>
      <div className="row">
        <button className="outline" onClick={() => addLayer("text", [], !ownLayers)}>
          <Type /> Add text box
        </button>
        <button className="outline" onClick={() => addLayer("box", [], !ownLayers)}>
          <Square /> Add panel
        </button>
      </div>
      {effectiveLayers.length > 0 && (
        <div className="layer-list">
          {effectiveLayers.map((l: any) => (
            <div key={l.id} className="row layer-row">
              <button
                className="ghost-sm"
                onClick={() => {
                  setLayerPath([l.id]);
                  setTarget({ owner: activeOwner, layer: l.id, page: l.page || 0 });
                }}
              >
                <Plus /> {l.text ? l.text.slice(0, 22) : l.sourcePart || "Panel"}
              </button>
              <button
                className="ghost-sm"
                onClick={() =>
                  patchDoc(
                    activeOwner,
                    { layers: writableLayers(!ownLayers).filter((x: any) => x.id !== l.id) },
                    "Remove container",
                  )
                }
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <Inheritance
        book={book}
        s={draft}
        id={activeOwner}
        onPatchDoc={patchDoc}
        onPatchSettings={patchSettings}
        onPatchTemplates={patchTemplates}
        onToast={setToast}
      />
    </div>
  );
}
