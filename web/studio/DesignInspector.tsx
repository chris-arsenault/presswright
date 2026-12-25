import React from "react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Lock,
  Plus,
  Square,
  Type,
  Unlock,
} from "lucide-react";
import { names, style, styleSources } from "../engine";
import { Inheritance } from "../Inheritance";
import { useStudio } from "../store";
import { Scrubber, Segmented, SwatchPicker } from "./Scrubber";

export function DesignInspector() {
  const { book, draft, docId, target, patchDoc, patchSettings, patchTemplates, snapshotUndo } =
    useStudio();

  const doc = book?.docs?.[docId];
  if (!doc) return null;
  const t = style(doc, draft);
  const src = styleSources(doc, draft);
  const design = draft.design?.[docId] || {};
  const allFonts = [...names, ...(book.fonts || []), ...(draft.fonts || [])];

  function addLayer(kind: "text" | "box") {
    const layers = [...(design.layers || [])];
    layers.push(
      kind === "text"
        ? {
            id: crypto.randomUUID(),
            page: target?.page || 0,
            x: Math.round(t.margin + 20),
            y: Math.round(t.margin + 120),
            w: 180,
            h: 64,
            text: "Notice text",
            size: 11,
            border: 0.75,
            exclude: true,
          }
        : {
            id: crypto.randomUUID(),
            page: target?.page || 0,
            x: Math.round(t.margin + 20),
            y: Math.round(t.margin + 120),
            w: 180,
            h: 90,
            color: "#ede7d9",
            border: 0.75,
            exclude: true,
          },
    );
    patchDoc(docId, { layers }, `Add ${kind} container`);
  }

  return (
    <div className="panel-stack">
      <div className="row">
        <Segmented
          value={design.review || "Draft"}
          onChange={(review) => patchDoc(docId, { review }, `Mark ${review}`)}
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
          onClick={() => patchDoc(docId, { locked: !design.locked }, "Toggle lock")}
        >
          {design.locked ? <Lock /> : <Unlock />}
        </button>
      </div>

      <small className="section-head">Typography</small>
      <div className="font-pills">
        {allFonts.map((fontName, i) => (
          <button
            key={fontName}
            className={t.font === i ? "active" : ""}
            onClick={() => patchDoc(docId, { font: i }, "Select typeface")}
          >
            {fontName.replace(/\.(ttf|otf)$/i, "").replace(/_/g, " ")}
          </button>
        ))}
      </div>

      <div className="scrub-grid">
        <Scrubber
          label="Size"
          value={Number(t.size)}
          min={7}
          max={36}
          step={0.2}
          unit=" pt"
          source={src.size}
          onStart={snapshotUndo}
          onChange={(size) => patchDoc(docId, { size }, "Type size", false)}
          onReset={() => patchDoc(docId, { size: null }, "Reset size")}
        />
        <Scrubber
          label="Leading"
          value={Number(t.leading)}
          min={1.05}
          max={2.6}
          step={0.05}
          unit="×"
          source={src.leading}
          onStart={snapshotUndo}
          onChange={(leading) => patchDoc(docId, { leading }, "Leading", false)}
          onReset={() => patchDoc(docId, { leading: null }, "Reset leading")}
        />
        <Scrubber
          label="Title"
          value={Number(t.titleSize || (doc.structure === "flow" ? 34 : 25))}
          min={12}
          max={64}
          step={1}
          unit=" pt"
          source={src.titleSize}
          onStart={snapshotUndo}
          onChange={(titleSize) => patchDoc(docId, { titleSize }, "Title size", false)}
          onReset={() => patchDoc(docId, { titleSize: null }, "Reset title size")}
        />
        <Scrubber
          label="Gap"
          value={Number(t.gap)}
          min={0}
          max={2.5}
          step={0.05}
          unit=" em"
          source={src.gap}
          onStart={snapshotUndo}
          onChange={(gap) => patchDoc(docId, { gap }, "Paragraph gap", false)}
          onReset={() => patchDoc(docId, { gap: null }, "Reset gap")}
        />
        <Scrubber
          label="Indent"
          value={Number(t.indent || 0)}
          min={0}
          max={48}
          step={1}
          unit=" pt"
          source={src.indent}
          onStart={snapshotUndo}
          onChange={(indent) => patchDoc(docId, { indent }, "First-line indent", false)}
          onReset={() => patchDoc(docId, { indent: null }, "Reset indent")}
        />
        <Scrubber
          label="Grid"
          value={Number(t.grid || 0)}
          min={0}
          max={32}
          step={0.5}
          unit=" pt"
          source={src.grid}
          onStart={snapshotUndo}
          onChange={(grid) => patchDoc(docId, { grid }, "Baseline grid", false)}
          onReset={() => patchDoc(docId, { grid: null }, "Reset grid")}
        />
      </div>

      <Segmented
        value={t.align || "left"}
        onChange={(align) => patchDoc(docId, { align }, `Align ${align}`)}
        options={[
          { value: "left", label: "Left", icon: <AlignLeft /> },
          { value: "justify", label: "Justify", icon: <AlignJustify /> },
          { value: "center", label: "Center", icon: <AlignCenter /> },
          { value: "right", label: "Right", icon: <AlignRight /> },
        ]}
      />

      <small className="section-head">Page &amp; Flow</small>
      <Segmented
        value={t.start || "any"}
        onChange={(start) => patchDoc(docId, { start }, `Start ${start}`)}
        options={[
          { value: "any", label: "Fresh" },
          { value: "continuous", label: "Share" },
          { value: "recto", label: "Recto" },
          { value: "verso", label: "Verso" },
        ]}
      />

      <div className="scrub-grid">
        <Scrubber
          label="Margin"
          value={Number(t.margin)}
          min={18}
          max={120}
          step={1}
          unit=" pt"
          source={src.margin}
          onStart={snapshotUndo}
          onChange={(margin) => patchDoc(docId, { margin }, "Margin", false)}
          onReset={() => patchDoc(docId, { margin: null }, "Reset margin")}
        />
        <Scrubber
          label="Columns"
          value={Number(t.columns || 1)}
          min={1}
          max={4}
          step={1}
          source={src.columns}
          onStart={snapshotUndo}
          onChange={(columns) => patchDoc(docId, { columns }, "Columns", false)}
          onReset={() => patchDoc(docId, { columns: null }, "Reset columns")}
        />
      </div>

      <div className="row">
        <button
          className={t.multiWrap ? "active" : "outline"}
          onClick={() => patchDoc(docId, { multiWrap: !t.multiWrap }, "Toggle dual-side wrap")}
        >
          Dual-side wrap
        </button>
        <button
          className={t.suppressOpener ? "active" : "outline"}
          onClick={() =>
            patchDoc(docId, { suppressOpener: !t.suppressOpener }, "Toggle opener running head")
          }
        >
          Clean opener
        </button>
      </div>

      <small className="section-head">Ink &amp; Stock</small>
      <SwatchPicker label="Ink" value={t.ink} onChange={(ink) => patchDoc(docId, { ink }, "Ink color")} />
      <SwatchPicker label="Accent" value={t.accent} onChange={(accent) => patchDoc(docId, { accent }, "Accent color")} />
      <SwatchPicker label="Paper" value={t.paper} onChange={(paper) => patchDoc(docId, { paper }, "Paper tint")} />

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
              <span>
                <Plus /> {l.text ? l.text.slice(0, 22) : l.sourcePart || "Panel"}
              </span>
              <button
                className="ghost-sm"
                onClick={() =>
                  patchDoc(
                    docId,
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

      <Inheritance
        book={book}
        s={draft}
        id={docId}
        act={(_op: string, payload: any) => {
          if (payload.settings) patchSettings(payload.settings, payload.label);
          if (payload.templates) patchTemplates(payload.templates, payload.label);
          if (payload.changes) {
            for (const c of payload.changes) patchDoc(c.id, c.patch, payload.label);
          }
        }}
      />
    </div>
  );
}
