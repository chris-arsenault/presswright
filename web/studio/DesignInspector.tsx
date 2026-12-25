import React, { useMemo, useState } from "react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  ChevronRight,
  CornerDownRight,
  FileType,
  Lock,
  Plus,
  Sparkles,
  Square,
  Type,
  Unlock,
  Upload,
} from "lucide-react";
import { send, uploadAsset } from "../api";
import { graphemes, names, style, styleSources } from "../engine";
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

const OT_FEATURES = ["liga", "dlig", "smcp", "onum", "lnum", "swsh", "kern", "tnum"] as const;
const FALLBACK_MODES = ["margin", "overlay", "facing", "inline"] as const;

export function DesignInspector() {
  const {
    book,
    draft,
    vol,
    docId,
    target,
    layerPath,
    setTarget,
    setLayerPath,
    patchDoc,
    patchSettings,
    patchTemplates,
    snapshotUndo,
    syncFromServer,
    setToast,
  } = useStudio();

  const [showOpenType, setShowOpenType] = useState(false);
  const [charIdx, setCharIdx] = useState(0);
  const [showFonts, setShowFonts] = useState(false);
  const [specimenText, setSpecimenText] = useState("Umbra∴go · Shale☽ Veil · 1842 fi fl");
  const [specimenRes, setSpecimenRes] = useState<any>(null);
  const [newTplName, setNewTplName] = useState("");
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [rankings, setRankings] = useState<any[] | null>(null);
  const [scopeLevel, setScopeLevel] = useState<"Template" | "Section" | "Volume" | "Publication">("Section");
  const [bindingRepair, setBindingRepair] = useState<any[] | null>(null);
  const [newRefDoc, setNewRefDoc] = useState("");
  const [newIdxTerm, setNewIdxTerm] = useState("");

  const activeOwner = target?.owner || docId;
  const doc = book?.docs?.[activeOwner];

  const allDocs = useMemo(() => Object.values(book?.docs || {}) as any[], [book]);

  if (!doc) return null;
  const t = style(doc, draft);
  const src = styleSources(doc, draft);
  const design = draft.design?.[activeOwner] || {};
  const allFonts = [...names, ...(book.fonts || []), ...(draft.fonts || [])];
  const namedTemplates = Object.keys(draft.templates || {});

  const fontMeta = (() => {
    try {
      return describe(t.font || 0);
    } catch {
      return { name: allFonts[t.font || 0] || "Lora", features: [], axes: {}, permissions: {}, restricted: false };
    }
  })();

  function addLayer(kind: "text" | "box", parentPath: string[] = []) {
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
    const nextLayers = parentPath.length
      ? updateLayerAtPath(design.layers || [], parentPath, (parent) => ({
          ...parent,
          children: [...(parent.children || []), newItem],
        }))
      : [...(design.layers || []), newItem];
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
      setToast(`Uploaded & registered ${f.name}`);
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      e.target.value = "";
    }
  }

  async function runSpecimen() {
    try {
      const { branch } = useStudio.getState();
      const res = await send("inspect_typography", {
        id: activeOwner,
        body: specimenText,
        ...(branch ? { alternative: branch } : {}),
      });
      setSpecimenRes(res);
    } catch (err: any) {
      setToast(err.message || String(err));
    }
  }

  // ── 1. CONTEXTUAL CONTAINER / GROUP INSPECTOR ────────────────────────────
  if (target?.layer) {
    const resolvedPath =
      layerPath.length && layerPath.at(-1) === target.layer
        ? layerPath
        : findLayerPath(design.layers || [], target.layer) || [target.layer];
    const layerObj = findLayerByPath(design.layers || [], resolvedPath);

    if (layerObj) {
      const patchLayer = (patch: any, label = "Edit container", pushUndo = true) => {
        const nextLayers = updateLayerAtPath(design.layers || [], resolvedPath, (cur) => ({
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
                if (resolvedPath.length > 1) {
                  const parentPath = resolvedPath.slice(0, -1);
                  setLayerPath(parentPath);
                  setTarget({ owner: activeOwner, layer: parentPath.at(-1), page: target.page });
                } else {
                  setLayerPath([]);
                  setTarget(null);
                }
              }}
            >
              <ArrowLeft /> {resolvedPath.length > 1 ? "Parent group" : "Work"}
            </button>
            <small>Container ({resolvedPath.length})</small>
          </div>

          <div className="layer-crumb">
            {resolvedPath.map((lid, idx) => (
              <button
                key={lid}
                className="ghost-sm"
                onClick={() => {
                  const sub = resolvedPath.slice(0, idx + 1);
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
                onChange={(e) => patchLayer({ text: e.target.value || undefined }, "Edit container text", false)}
              />
            </>
          )}

          <div className="row">
            <select
              aria-label="Mount source passage"
              value={layerObj.sourcePart || ""}
              onChange={(e) =>
                patchLayer({ sourcePart: e.target.value || undefined }, "Mount passage")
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

          <SwatchPicker
            label="Fill"
            value={layerObj.color || "#ede7d9"}
            onChange={(color) => patchLayer({ color }, "Container fill")}
          />
          <SwatchPicker
            label="Gradient"
            value={layerObj.gradient || layerObj.color || "#ede7d9"}
            onChange={(gradient) => patchLayer({ gradient }, "Container gradient")}
          />

          <small className="section-head">Nested Children ({(layerObj.children || []).length})</small>
          <div className="row">
            <button className="outline" onClick={() => addLayer("text", resolvedPath)}>
              <Type /> Child text
            </button>
            <button className="outline" onClick={() => addLayer("box", resolvedPath)}>
              <Square /> Child box
            </button>
          </div>
          {(layerObj.children || []).map((child: any) => (
            <div key={child.id} className="row layer-row">
              <button
                className="ghost-sm"
                onClick={() => {
                  const childPath = [...resolvedPath, child.id];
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
                    { layers: removeLayerAtPath(design.layers || [], [...resolvedPath, child.id]) },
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
                { layers: removeLayerAtPath(design.layers || [], resolvedPath) },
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
                onClick={() => patchNote({ mode }, `Note ${mode}`)}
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
          onClick={async () => {
            try {
              const res = await send("inspect_bindings", { id: activeOwner });
              setBindingRepair(res.unresolved || []);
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
    const patchPart = (patch: any, label = "Style passage", pushUndo = true) =>
      patchDoc(activeOwner, { parts: { [partId]: patch } }, label, pushUndo);
    const chars = srcPart ? graphemes(srcPart.body) : [];
    const safeCharIdx = Math.min(Math.max(0, charIdx), Math.max(0, chars.length - 1));
    const letterOverride = pStyle.letters?.[safeCharIdx] || {};

    return (
      <div className="panel-stack">
        <div className="row context-head">
          <button className="ghost-sm" onClick={() => setTarget(null)}>
            <ArrowLeft /> Work
          </button>
          <small>Passage · {partId}</small>
        </div>

        <small className="section-head">Paragraph Typography</small>
        <div className="scrub-grid">
          <Scrubber label="Size" value={Number(pStyle.size ?? t.size)} min={6.5} max={42} step={0.2} unit=" pt" onStart={snapshotUndo} onChange={(size) => patchPart({ size }, "Passage size", false)} />
          <Scrubber label="Leading" value={Number(pStyle.leading ?? t.leading)} min={1.0} max={2.6} step={0.05} unit="×" onStart={snapshotUndo} onChange={(leading) => patchPart({ leading }, "Passage leading", false)} />
          <Scrubber label="Tracking" value={Number(pStyle.tracking ?? 0)} min={-2} max={8} step={0.1} unit=" pt" onStart={snapshotUndo} onChange={(tracking) => patchPart({ tracking }, "Tracking", false)} />
          <Scrubber label="Before" value={Number(pStyle.before ?? 0)} min={0} max={72} step={1} unit=" pt" onStart={snapshotUndo} onChange={(before) => patchPart({ before }, "Space before", false)} />
          <Scrubber label="After" value={Number(pStyle.after ?? 0)} min={0} max={72} step={1} unit=" pt" onStart={snapshotUndo} onChange={(after) => patchPart({ after }, "Space after", false)} />
          <Scrubber label="Indent" value={Number(pStyle.indent ?? t.indent ?? 0)} min={0} max={60} step={1} unit=" pt" onStart={snapshotUndo} onChange={(indent) => patchPart({ indent }, "Indent", false)} />
          <Scrubber label="Hanging" value={Number(pStyle.hanging ?? 0)} min={0} max={60} step={1} unit=" pt" onStart={snapshotUndo} onChange={(hanging) => patchPart({ hanging }, "Hanging indent", false)} />
          <Scrubber label="Drop Cap" value={Number(pStyle.dropLines ?? 0)} min={0} max={5} step={1} onStart={snapshotUndo} onChange={(dropLines) => patchPart({ dropLines }, "Drop cap", false)} />
        </div>

        <Segmented
          value={pStyle.align || t.align || "left"}
          onChange={(align) => patchPart({ align }, `Align ${align}`)}
          options={[
            { value: "left", label: "Left", icon: <AlignLeft /> },
            { value: "justify", label: "Justify", icon: <AlignJustify /> },
            { value: "center", label: "Center", icon: <AlignCenter /> },
            { value: "right", label: "Right", icon: <AlignRight /> },
          ]}
        />

        <div className="row wrap-chips">
          <button
            className={pStyle.hyphenate ? "active" : "outline"}
            onClick={() => patchPart({ hyphenate: !pStyle.hyphenate }, "Toggle hyphenate")}
          >
            Hyphenate
          </button>
          <button
            className={pStyle.keep ? "active" : "outline"}
            onClick={() => patchPart({ keep: !pStyle.keep }, "Toggle keep")}
          >
            Keep together
          </button>
          <button
            className={pStyle.breakBefore ? "active" : "outline"}
            onClick={() => patchPart({ breakBefore: !pStyle.breakBefore }, "Toggle break before")}
          >
            Page break before
          </button>
        </div>

        <button className="outline" onClick={() => setShowOpenType(!showOpenType)}>
          <Sparkles /> {showOpenType ? "Hide" : "Show"} OpenType, Axes &amp; Graphemes
        </button>

        {showOpenType && (
          <div className="ot-panel">
            <small className="section-head">OpenType Features</small>
            <div className="row wrap-chips">
              {OT_FEATURES.map((tag) => {
                const on = !!pStyle.features?.[tag];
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
                      value={Number(pStyle.axes?.[tag] ?? ax.default ?? ax.min)}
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
                <small className="section-head">
                  Grapheme #{safeCharIdx + 1}: &ldquo;{chars[safeCharIdx]}&rdquo;
                </small>
                <div className="grapheme-strip">
                  {chars.slice(0, 48).map((ch, idx) => (
                    <button
                      key={idx}
                      className={idx === safeCharIdx ? "active" : ""}
                      onClick={() => setCharIdx(idx)}
                    >
                      {ch === " " ? "·" : ch}
                    </button>
                  ))}
                </div>
                <div className="scrub-grid">
                  <Scrubber
                    label="Char Pt"
                    value={Number(letterOverride.size ?? pStyle.size ?? t.size)}
                    min={6}
                    max={72}
                    step={0.5}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(size) =>
                      patchPart({ letters: { [safeCharIdx]: { size } } }, "Char size", false)
                    }
                  />
                  <Scrubber
                    label="Kern"
                    value={Number(letterOverride.kern ?? 0)}
                    min={-12}
                    max={12}
                    step={0.2}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(kern) =>
                      patchPart({ letters: { [safeCharIdx]: { kern } } }, "Char kern", false)
                    }
                  />
                  <Scrubber
                    label="Raise"
                    value={Number(letterOverride.raise ?? 0)}
                    min={-12}
                    max={20}
                    step={0.5}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(raise) =>
                      patchPart({ letters: { [safeCharIdx]: { raise } } }, "Baseline shift", false)
                    }
                  />
                  <Scrubber
                    label="Scale"
                    value={Number(letterOverride.scale ?? 1)}
                    min={0.5}
                    max={2}
                    step={0.05}
                    unit="×"
                    onStart={snapshotUndo}
                    onChange={(scale) =>
                      patchPart({ letters: { [safeCharIdx]: { scale } } }, "Char scale", false)
                    }
                  />
                  <Scrubber
                    label="Angle"
                    value={Number(letterOverride.angle ?? 0)}
                    min={-45}
                    max={45}
                    step={1}
                    unit="°"
                    onStart={snapshotUndo}
                    onChange={(angle) =>
                      patchPart({ letters: { [safeCharIdx]: { angle } } }, "Char angle", false)
                    }
                  />
                  <Scrubber
                    label="Outline"
                    value={Number(letterOverride.outline ?? 0)}
                    min={0}
                    max={3}
                    step={0.2}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(outline) =>
                      patchPart({ letters: { [safeCharIdx]: { outline } } }, "Char outline", false)
                    }
                  />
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
  const scopeCount = (() => {
    const order = draft.orders?.[vol] || [];
    if (scopeLevel === "Publication") return allDocs.length;
    if (scopeLevel === "Volume") return order.length;
    if (scopeLevel === "Section")
      return allDocs.filter((d) => (d.group_id || d.group) === (doc.group_id || doc.group)).length;
    const tpl = design.template || doc.kind;
    return allDocs.filter((d) => (draft.design?.[d.id]?.template || d.kind) === tpl).length;
  })();

  function propagateDesignToScope() {
    const sharedPatch: Record<string, any> = {};
    for (const k of ["font", "size", "leading", "align", "gap", "indent", "margin", "columns", "ink", "accent", "paper"]) {
      if (design[k] !== undefined) sharedPatch[k] = design[k];
    }
    if (!Object.keys(sharedPatch).length) {
      setToast("No local overrides to propagate");
      return;
    }
    if (scopeLevel === "Publication") {
      patchSettings(sharedPatch, "Promote styles to Publication");
    } else if (scopeLevel === "Volume") {
      patchSettings({ volumeStyles: { [vol]: sharedPatch } }, `Promote styles to Volume ${vol + 1}`);
    } else if (scopeLevel === "Section") {
      const key = doc.group_id || doc.group || "Works";
      patchSettings({ sectionStyles: { [key]: sharedPatch } }, `Promote styles to ${key}`);
    } else {
      const tpl = design.template || doc.kind;
      patchTemplates({ [tpl]: sharedPatch }, `Promote styles to template ${tpl}`);
    }
    setToast(`Promoted overrides to ${scopeLevel} (${scopeCount} works)`);
  }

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
            title="Score all named templates in context"
            onClick={async () => {
              try {
                const res = await send("rank_templates", {
                  id: activeOwner,
                  assets: namedTemplates,
                });
                setRankings(res.rankings || []);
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
                ...(design.layers?.length ? { layers: promote(design.layers, doc) } : {}),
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

      <small className="section-head">Typography</small>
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

      <div className="scrub-grid">
        <Scrubber label="Margin" value={Number(t.margin)} min={18} max={120} step={1} unit=" pt" source={src.margin} onStart={snapshotUndo} onChange={(margin) => patchDoc(activeOwner, { margin }, "Margin", false)} onReset={() => patchDoc(activeOwner, { margin: null }, "Reset margin")} />
        <Scrubber label="Columns" value={Number(t.columns || 1)} min={1} max={4} step={1} source={src.columns} onStart={snapshotUndo} onChange={(columns) => patchDoc(activeOwner, { columns }, "Columns", false)} onReset={() => patchDoc(activeOwner, { columns: null }, "Reset columns")} />
        <Scrubber label="Extent" value={Number(t.extent || 0)} min={0} max={24} step={1} unit=" pp" source={src.extent} onStart={snapshotUndo} onChange={(extent) => patchDoc(activeOwner, { extent: extent || null }, "Page budget", false)} />
        <Scrubber label="Min Pt" value={Number(t.minimumSize || 0)} min={0} max={18} step={0.5} unit=" pt" source={src.minimumSize} onStart={snapshotUndo} onChange={(minimumSize) => patchDoc(activeOwner, { minimumSize: minimumSize || null }, "Minimum type", false)} />
        <Scrubber label="Gap Pt" value={Number(t.separation ?? 18)} min={0} max={72} step={2} unit=" pt" source={src.separation} onStart={snapshotUndo} onChange={(separation) => patchDoc(activeOwner, { separation }, "Share gap", false)} />
        <Scrubber label="Bind Loss" value={Number(draft.settings?.bindingLoss ?? 24)} min={0} max={60} step={2} unit=" pt" onStart={snapshotUndo} onChange={(bindingLoss) => patchSettings({ bindingLoss }, "Binding loss overlay", false)} />
      </div>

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
                  : { first: 1, pages: t.extent || 2, allowPadding: true },
              },
              "Toggle locked spread",
            )
          }
        >
          Lock spread
        </button>
      </div>

      <small className="section-head">Ink &amp; Stock</small>
      <SwatchPicker label="Ink" value={t.ink} source={src.ink} onReset={() => patchDoc(activeOwner, { ink: null }, "Reset ink")} onChange={(ink) => patchDoc(activeOwner, { ink }, "Ink color")} />
      <SwatchPicker label="Accent" value={t.accent} source={src.accent} onReset={() => patchDoc(activeOwner, { accent: null }, "Reset accent")} onChange={(accent) => patchDoc(activeOwner, { accent }, "Accent color")} />
      <SwatchPicker label="Paper" value={t.paper} source={src.paper} onReset={() => patchDoc(activeOwner, { paper: null }, "Reset paper")} onChange={(paper) => patchDoc(activeOwner, { paper }, "Paper tint")} />

      <small className="section-head">Containers</small>
      <div className="row">
        <button className="outline" onClick={() => addLayer("text")}>
          <Type /> Add text box
        </button>
        <button className="outline" onClick={() => addLayer("box")}>
          <Square /> Add panel
        </button>
      </div>
      {(design.layers || []).length > 0 && (
        <div className="layer-list">
          {(design.layers || []).map((l: any) => (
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
                    { layers: design.layers.filter((x: any) => x.id !== l.id) },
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

      <small className="section-head">Propagate Local Overrides</small>
      <Segmented<"Template" | "Section" | "Volume" | "Publication">
        value={scopeLevel}
        onChange={setScopeLevel}
        options={[
          { value: "Template", label: "Tpl" },
          { value: "Section", label: "Sec" },
          { value: "Volume", label: "Vol" },
          { value: "Publication", label: "Pub" },
        ]}
      />
      <button className="outline" onClick={propagateDesignToScope}>
        Apply local overrides to {scopeLevel} ({scopeCount} works)
      </button>
    </div>
  );
}
