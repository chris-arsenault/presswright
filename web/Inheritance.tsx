import React, { useMemo, useState } from "react";
import { AlertTriangle, RotateCcw, Share2 } from "lucide-react";
import { style, styleSources } from "./engine";
import { promote } from "./templates";
import { useStudio } from "./store";
import { Segmented } from "./studio/Scrubber";

type Scope = "Template" | "Section" | "Volume" | "Publication";

type PropertyGroup = {
  id: string;
  label: string;
  hint: string;
  keys: string[];
};

const GROUPS: PropertyGroup[] = [
  {
    id: "type",
    label: "Type",
    hint: "Face, size, leading, title size, alignment, form, features & axes",
    keys: [
      "font",
      "size",
      "leading",
      "titleSize",
      "align",
      "form",
      "minimumSize",
      "features",
      "axes",
    ],
  },
  {
    id: "spacing",
    label: "Spacing",
    hint: "Paragraph gap, indent, baseline grid, columns, channel & share gap",
    keys: ["gap", "indent", "grid", "columns", "channel", "separation"],
  },
  {
    id: "margins",
    label: "Margins",
    hint: "Margins, start rule, wrap, image height, running heads & flow rules",
    keys: [
      "margin",
      "start",
      "wrap",
      "height",
      "repeatHeading",
      "suppressOpener",
      "keepTogether",
      "multiWrap",
    ],
  },
  {
    id: "palette",
    label: "Palette",
    hint: "Ink, accent, paper tint, print flood & background image",
    keys: ["ink", "accent", "paper", "printPaper", "background"],
  },
  {
    id: "notes",
    label: "Notes",
    hint: "Default historian note placement mode",
    keys: ["noteMode"],
  },
  {
    id: "containers",
    label: "Containers",
    hint: "Promoted container boxes & groups",
    keys: ["layers"],
  },
];

export interface InheritanceProps {
  book: any;
  s: any;
  id: string;
  onPatchDoc?: (id: string, patch: any, label?: string) => void;
  onPatchSettings?: (patch: any, label?: string) => void;
  onPatchTemplates?: (patch: any, label?: string) => void;
  onToast?: (msg: string) => void;
}

export function Inheritance({
  book,
  s,
  id,
  onPatchDoc,
  onPatchSettings,
  onPatchTemplates,
  onToast,
}: InheritanceProps) {
  const store = useStudio();
  const patchDoc = onPatchDoc || store.patchDoc;
  const patchSettings = onPatchSettings || store.patchSettings;
  const patchTemplates = onPatchTemplates || store.patchTemplates;
  const notify = onToast || store.setToast;

  const d = book?.docs?.[id];
  const group = d?.group_id || d?.group || "";
  const vol = (s?.orders || []).findIndex((l: string[]) => l.includes(id));

  const [scope, setScope] = useState<Scope>("Template");
  const [selected, setSelected] = useState<string[]>(["type", "spacing"]);

  const effectiveScope: Scope =
    scope === "Section" && !group
      ? "Template"
      : scope === "Volume" && vol < 0
        ? "Template"
        : scope;

  const template = s?.design?.[id]?.template || d?.kind || "";
  const t = useMemo(() => (d && s ? style(d, s) : {}), [d, s]);
  const sources = useMemo(() => (d && s ? styleSources(d, s) : {}), [d, s]);

  const activeGroups = useMemo(
    () => GROUPS.filter((g) => selected.includes(g.id)),
    [selected],
  );
  const activeKeys = useMemo(
    () => activeGroups.flatMap((g) => g.keys),
    [activeGroups],
  );

  const patch = useMemo(() => {
    const out: Record<string, any> = {};
    if (!d) return out;
    for (const k of activeKeys) {
      if (k === "layers") {
        const srcLayers = Array.isArray(s?.design?.[id]?.layers)
          ? s.design[id].layers
          : t.layers;
        if (Array.isArray(srcLayers) && srcLayers.length > 0) {
          out.layers = promote(srcLayers, d);
        }
      } else if (t[k] !== undefined) {
        out[k] = t[k];
      }
    }
    return out;
  }, [activeKeys, d, id, s, t]);

  const localOverrideKeys = useMemo(
    () => activeKeys.filter((k) => sources[k] === "Work"),
    [activeKeys, sources],
  );

  const { affected, locked } = useMemo(() => {
    if (!book?.docs || !s || !Object.keys(patch).length) {
      return { affected: [] as any[], locked: [] as any[] };
    }
    const nextState = structuredClone({
      settings: s.settings || {},
      templates: s.templates || {},
      design: s.design || {},
      orders: s.orders || [],
    });
    if (effectiveScope === "Section" && group) {
      nextState.settings.sectionStyles = {
        ...(nextState.settings.sectionStyles || {}),
        [group]: { ...(nextState.settings.sectionStyles?.[group] || {}), ...patch },
      };
    } else if (effectiveScope === "Volume" && vol >= 0) {
      nextState.settings.volumeStyles = {
        ...(nextState.settings.volumeStyles || {}),
        [vol]: { ...(nextState.settings.volumeStyles?.[vol] || {}), ...patch },
      };
    } else if (effectiveScope === "Template") {
      nextState.templates[template] = {
        ...(nextState.templates[template] || {}),
        ...patch,
      };
    } else {
      Object.assign(nextState.settings, patch);
    }
    const patchKeys = Object.keys(patch);
    const changed = Object.values(book.docs).filter((doc: any) => {
      const before = style(doc, s);
      const after = style(doc, nextState);
      return patchKeys.some((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    }) as any[];
    const lockedDocs = changed.filter((doc) => s.design?.[doc.id]?.locked);
    return { affected: changed, locked: lockedDocs };
  }, [book, effectiveScope, group, patch, s, template, vol]);

  if (!d) return null;

  const scopeOptions: Array<{ value: Scope; label: string }> = [
    { value: "Template", label: "Tpl" },
    ...(group ? [{ value: "Section" as const, label: "Sec" }] : []),
    ...(vol >= 0 ? [{ value: "Volume" as const, label: "Vol" }] : []),
    { value: "Publication", label: "Pub" },
  ];

  const scopeTargetName =
    effectiveScope === "Template"
      ? template
      : effectiveScope === "Section"
        ? group
        : effectiveScope === "Volume"
          ? (s.volumes || book.volumes || [])[vol] || `Volume ${vol + 1}`
          : book.title || "Publication";

  function toggleGroup(groupId: string) {
    setSelected((prev) =>
      prev.includes(groupId) ? prev.filter((x) => x !== groupId) : [...prev, groupId],
    );
  }

  function handleShare() {
    if (!Object.keys(patch).length || locked.length > 0) return;
    const groupNames = activeGroups.map((g) => g.label).join(", ");
    const label = `Share ${groupNames} with ${effectiveScope}`;
    if (effectiveScope === "Template") {
      patchTemplates({ [template]: patch }, label);
    } else if (effectiveScope === "Section" && group) {
      patchSettings({ sectionStyles: { [group]: patch } }, label);
    } else if (effectiveScope === "Volume" && vol >= 0) {
      patchSettings({ volumeStyles: { [vol]: patch } }, label);
    } else {
      patchSettings(patch, label);
    }
    notify(
      `Shared ${groupNames} with ${effectiveScope} (${affected.length} work${affected.length === 1 ? "" : "s"} updated)`,
    );
  }

  function handleResetOverrides() {
    if (!localOverrideKeys.length) return;
    const resetPatch = Object.fromEntries(localOverrideKeys.map((k) => [k, null]));
    patchDoc(id, resetPatch, "Restore inherited styles");
    notify(`Reset ${localOverrideKeys.length} local override${localOverrideKeys.length === 1 ? "" : "s"}`);
  }

  return (
    <div className="ot-panel">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <small className="section-head" style={{ margin: 0 }}>
          Share &amp; Inheritance
        </small>
        {localOverrideKeys.length > 0 && (
          <button
            className="ghost-sm"
            title={`Reset ${localOverrideKeys.length} local overrides in selected groups`}
            onClick={handleResetOverrides}
          >
            <RotateCcw /> Reset ({localOverrideKeys.length})
          </button>
        )}
      </div>

      <div className="row wrap-chips">
        {GROUPS.map((g) => {
          const isSelected = selected.includes(g.id);
          const localCount = g.keys.filter((k) => sources[k] === "Work").length;
          const groupSources = Array.from(
            new Set(g.keys.map((k) => sources[k]).filter((v) => v && v !== "Default")),
          );
          const tip = `${g.hint}${groupSources.length ? ` · Sources: ${groupSources.join(", ")}` : ""}`;
          return (
            <button
              key={g.id}
              className={isSelected ? "active" : "outline"}
              title={tip}
              onClick={() => toggleGroup(g.id)}
            >
              {g.label}
              {localCount > 0 && (
                <i className="origin-dot" style={{ marginLeft: 4 }}>
                  W
                </i>
              )}
            </button>
          );
        })}
      </div>

      <Segmented<Scope>
        value={effectiveScope}
        onChange={setScope}
        options={scopeOptions}
      />

      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
        <small>
          <strong>{scopeTargetName}</strong> ·{" "}
          {Object.keys(patch).length === 0
            ? "Select a group to share"
            : affected.length === 0
              ? "No other works change"
              : `${affected.length} work${affected.length === 1 ? "" : "s"} will change`}
        </small>
        {affected.length > 0 && (
          <small style={{ color: "#6c665d" }}>
            {affected
              .slice(0, 3)
              .map((doc) => doc.title)
              .join(" · ")}
            {affected.length > 3 ? ` · +${affected.length - 3} more` : ""}
          </small>
        )}
      </div>

      {locked.length > 0 && (
        <div className="warn-line">
          <AlertTriangle />
          <span>
            {locked.length} locked work{locked.length === 1 ? "" : "s"} would change (
            {locked
              .slice(0, 2)
              .map((doc) => doc.title)
              .join(", ")}
            {locked.length > 2 ? ` +${locked.length - 2}` : ""})
          </span>
        </div>
      )}

      <button
        className="primary"
        disabled={!Object.keys(patch).length || locked.length > 0}
        onClick={handleShare}
      >
        <Share2 /> Share to {effectiveScope} ({affected.length})
      </button>
    </div>
  );
}
