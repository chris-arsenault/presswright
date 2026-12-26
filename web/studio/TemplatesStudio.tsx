import React, { useMemo, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  Copy,
  Frame,
  Heading,
  Image as ImageIcon,
  LayoutTemplate,
  PanelTop,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { mediaUrl, uploadAsset } from "../api";
import {
  compose,
  defaultBackgroundSpec,
  defaultChapterHeaderSpec,
  defaults,
  names,
  resolveRunningFooter,
  resolveRunningHeader,
  type ChapterHeaderSpec,
  type PageBackgroundSpec,
  type RunningConfig,
} from "../engine";
import { useStudio, type TemplateStudioTab } from "../store";
import { MediaImg } from "./ArtDeck";
import { SpreadLeaf } from "./CanvasStage";
import { Scrubber, Segmented, SwatchPicker } from "./Scrubber";

const TOKENS = [
  "{book}",
  "{volume}",
  "{section}",
  "{title}",
  "{shortTitle}",
  "{kind}",
  "{folio}",
  "{folioRoman}",
  "{folioRomanLower}",
] as const;

const ORNAMENTS = ["", "✦", "❖", "—", "❄", "§", "· · ·"] as const;

type RunningSlotKey =
  | "versoLeft"
  | "versoCenter"
  | "versoRight"
  | "rectoLeft"
  | "rectoCenter"
  | "rectoRight";

function uniqueName(base: string, existing: string[]): string {
  if (!existing.includes(base)) return base;
  let n = 2;
  while (existing.includes(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export function TemplatesStudio() {
  const {
    book,
    draft,
    docId,
    vol,
    templateTab,
    setTemplateTab,
    patchDoc,
    patchSettings,
    patchTemplates,
    snapshotUndo,
    setToast,
  } = useStudio();

  const [selectedName, setSelectedName] = useState<string>("");
  const [creatingName, setCreatingName] = useState("");
  const [previewDocId, setPreviewDocId] = useState<string>(docId || "");
  const [previewSpread, setPreviewSpread] = useState<"opener" | "interior">("opener");
  const [runningKind, setRunningKind] = useState<"header" | "footer">("header");
  const [focusedSlot, setFocusedSlot] = useState<RunningSlotKey>("rectoRight");
  const [uploadingBg, setUploadingBg] = useState(false);
  const bgFileRef = useRef<HTMLInputElement>(null);
  const bannerFileRef = useRef<HTMLInputElement>(null);

  const allDocs = useMemo(() => Object.values(book?.docs || {}) as any[], [book]);
  const allFonts = useMemo(
    () => Array.from(new Set([...names, ...(book?.fonts || []), ...(draft?.fonts || [])])),
    [book?.fonts, draft?.fonts],
  );
  const volumes: string[] = draft?.volumes || book?.volumes || [];

  const sections = useMemo(() => {
    const set = new Set<string>();
    for (const d of allDocs) {
      const key = d.group_id || d.group;
      if (key) set.add(key);
    }
    return [...set].sort((a, b) => a.localeCompare(b, "en"));
  }, [allDocs]);

  const kinds = useMemo(() => {
    const set = new Set<string>();
    for (const d of allDocs) {
      if (d.kind) set.add(d.kind);
    }
    return [...set].sort((a, b) => a.localeCompare(b, "en"));
  }, [allDocs]);

  const allArtAssets = useMemo(() => {
    const set = new Set<string>();
    for (const d of allDocs) {
      for (const a of d.art || []) set.add(a);
      for (const sl of d.slots || []) {
        if (sl.asset) set.add(sl.asset);
        for (const c of sl.candidates || []) set.add(c);
      }
    }
    for (const bg of Object.values(draft?.settings?.backgrounds || {}) as any[]) {
      if (bg?.image) set.add(bg.image);
    }
    for (const ch of Object.values(draft?.settings?.chapterHeaders || {}) as any[]) {
      if (ch?.bannerImage) set.add(ch.bannerImage);
    }
    if (draft?.settings?.uploadedBackgrounds) {
      for (const u of draft.settings.uploadedBackgrounds) set.add(u);
    }
    return [...set].filter(Boolean);
  }, [allDocs, draft?.settings]);

  const pageTemplates: Record<string, any> = draft?.templates || {};
  const backgrounds: Record<string, PageBackgroundSpec> = draft?.settings?.backgrounds || {};
  const chapterHeaders: Record<string, ChapterHeaderSpec> = draft?.settings?.chapterHeaders || {};
  const runningHeaders: Record<string, RunningConfig> = draft?.settings?.runningHeaders || {};
  const runningFooters: Record<string, RunningConfig> = draft?.settings?.runningFooters || {};

  const currentMap: Record<string, any> =
    templateTab === "templates"
      ? pageTemplates
      : templateTab === "backgrounds"
        ? backgrounds
        : templateTab === "chapterHeaders"
          ? chapterHeaders
          : runningKind === "header"
            ? runningHeaders
            : runningFooters;

  const itemNames = Object.keys(currentMap).sort((a, b) => a.localeCompare(b, "en"));
  const activeName = itemNames.includes(selectedName) ? selectedName : itemNames[0] || "";
  const activeItem = activeName ? currentMap[activeName] : null;

  const sampleDoc =
    book?.docs?.[previewDocId] ||
    book?.docs?.[docId] ||
    book?.docs?.[draft?.orders?.[vol]?.[0]] ||
    allDocs[0];

  const settingKeyForTab =
    templateTab === "templates"
      ? "template"
      : templateTab === "backgrounds"
        ? "backgroundTemplate"
        : templateTab === "chapterHeaders"
          ? "chapterHeaderTemplate"
          : runningKind === "header"
            ? "runningHeaderTemplate"
            : "runningFooterTemplate";

  function createItem() {
    const fallbackBase =
      templateTab === "templates"
        ? "Custom Page Template"
        : templateTab === "backgrounds"
          ? "Custom Background"
          : templateTab === "chapterHeaders"
            ? "Custom Chapter Header"
            : runningKind === "header"
              ? "Custom Header"
              : "Custom Footer";
    const name = uniqueName((creatingName.trim() || fallbackBase), itemNames);
    if (templateTab === "templates") {
      patchTemplates(
        {
          [name]: {
            font: draft.settings?.font ?? defaults.font,
            size: draft.settings?.size ?? defaults.size,
            leading: draft.settings?.leading ?? defaults.leading,
            margin: draft.settings?.margin ?? defaults.margin,
            columns: 1,
            align: "left",
            ink: draft.settings?.ink ?? defaults.ink,
            accent: draft.settings?.accent ?? defaults.accent,
            paper: draft.settings?.paper ?? defaults.paper,
          },
        },
        `Create template ${name}`,
      );
    } else if (templateTab === "backgrounds") {
      patchSettings(
        { backgrounds: { [name]: defaultBackgroundSpec() } },
        `Create background ${name}`,
      );
    } else if (templateTab === "chapterHeaders") {
      patchSettings(
        { chapterHeaders: { [name]: defaultChapterHeaderSpec() } },
        `Create chapter header ${name}`,
      );
    } else if (runningKind === "header") {
      patchSettings(
        {
          runningHeaders: {
            [name]: {
              ...resolveRunningHeader(draft.settings?.runningHeader),
              preset: "custom",
            },
          },
        },
        `Create running header ${name}`,
      );
    } else {
      patchSettings(
        {
          runningFooters: {
            [name]: {
              ...resolveRunningFooter(draft.settings?.runningFooter),
              preset: "custom",
            },
          },
        },
        `Create running footer ${name}`,
      );
    }
    setSelectedName(name);
    setCreatingName("");
    setToast(`Created "${name}"`);
  }

  function duplicateItem(name: string) {
    const src = currentMap[name];
    if (!src) return;
    const copy = uniqueName(`${name} Copy`, itemNames);
    if (templateTab === "templates") {
      patchTemplates({ [copy]: structuredClone(src) }, `Duplicate template ${copy}`);
    } else {
      const libKey =
        templateTab === "backgrounds"
          ? "backgrounds"
          : templateTab === "chapterHeaders"
            ? "chapterHeaders"
            : runningKind === "header"
              ? "runningHeaders"
              : "runningFooters";
      patchSettings({ [libKey]: { [copy]: structuredClone(src) } }, `Duplicate ${copy}`);
    }
    setSelectedName(copy);
  }

  function deleteItem(name: string) {
    if (templateTab === "templates") {
      patchTemplates({ [name]: null }, `Delete template ${name}`);
    } else {
      const libKey =
        templateTab === "backgrounds"
          ? "backgrounds"
          : templateTab === "chapterHeaders"
            ? "chapterHeaders"
            : runningKind === "header"
              ? "runningHeaders"
              : "runningFooters";
      patchSettings({ [libKey]: { [name]: null } }, `Delete ${name}`);
    }
    if (selectedName === name) setSelectedName("");
  }

  function patchActive(patch: Record<string, any>, label = "Edit custom template", pushUndo = true) {
    if (!activeName) return;
    if (templateTab === "templates") {
      patchTemplates({ [activeName]: patch }, label, pushUndo);
    } else {
      const libKey =
        templateTab === "backgrounds"
          ? "backgrounds"
          : templateTab === "chapterHeaders"
            ? "chapterHeaders"
            : runningKind === "header"
              ? "runningHeaders"
              : "runningFooters";
      patchSettings({ [libKey]: { [activeName]: patch } }, label, pushUndo);
    }
  }

  function toggleApplyToEdition() {
    if (!activeName) return;
    const isApplied = draft.settings?.[settingKeyForTab] === activeName;
    patchSettings(
      { [settingKeyForTab]: isApplied ? null : activeName },
      isApplied ? `Remove "${activeName}" from edition` : `Apply "${activeName}" to whole edition`,
    );
  }

  function toggleApplyToVolume(vi: number) {
    if (!activeName) return;
    const isApplied = draft.settings?.volumeStyles?.[vi]?.[settingKeyForTab] === activeName;
    patchSettings(
      { volumeStyles: { [vi]: { [settingKeyForTab]: isApplied ? null : activeName } } },
      isApplied
        ? `Remove "${activeName}" from ${volumes[vi]}`
        : `Apply "${activeName}" to ${volumes[vi]}`,
    );
  }

  function toggleApplyToSection(secKey: string) {
    if (!activeName) return;
    const isApplied = draft.settings?.sectionStyles?.[secKey]?.[settingKeyForTab] === activeName;
    patchSettings(
      { sectionStyles: { [secKey]: { [settingKeyForTab]: isApplied ? null : activeName } } },
      isApplied
        ? `Remove "${activeName}" from ${secKey}`
        : `Apply "${activeName}" to ${secKey}`,
    );
  }

  function toggleApplyToWork() {
    if (!activeName || !sampleDoc) return;
    const isApplied = draft.design?.[sampleDoc.id]?.[settingKeyForTab] === activeName;
    patchDoc(
      sampleDoc.id,
      { [settingKeyForTab]: isApplied ? null : activeName },
      isApplied
        ? `Remove "${activeName}" from ${sampleDoc.title}`
        : `Apply "${activeName}" to ${sampleDoc.title}`,
    );
  }

  function countAssignments(name: string): string[] {
    const badges: string[] = [];
    if (draft?.settings?.[settingKeyForTab] === name) badges.push("Edition");
    volumes.forEach((vName, vi) => {
      if (draft?.settings?.volumeStyles?.[vi]?.[settingKeyForTab] === name) badges.push(vName);
    });
    for (const sec of sections) {
      if (draft?.settings?.sectionStyles?.[sec]?.[settingKeyForTab] === name) badges.push(sec);
    }
    const workCount = Object.values(draft?.design || {}).filter(
      (d: any) => d?.[settingKeyForTab] === name,
    ).length;
    if (workCount > 0) badges.push(`${workCount} ${workCount === 1 ? "work" : "works"}`);
    return badges;
  }

  async function handleUploadImage(
    e: React.ChangeEvent<HTMLInputElement>,
    onUploaded: (assetName: string) => void,
  ) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setUploadingBg(true);
    try {
      const assetName = `bg-${crypto.randomUUID().slice(0, 8)}-${f.name.replace(/[^A-Za-z0-9._-]/g, "_")}`;
      await uploadAsset("art", assetName, f);
      const existing = draft.settings?.uploadedBackgrounds || [];
      patchSettings(
        { uploadedBackgrounds: Array.from(new Set([...existing, assetName])) },
        "Upload background artwork",
      );
      onUploaded(assetName);
      setToast(`Uploaded ${f.name}`);
    } catch (err: any) {
      setToast(err.message || String(err));
    } finally {
      setUploadingBg(false);
    }
  }

  // Live preview: compose the chosen sample work with the currently edited custom template applied directly!
  const previewPages = useMemo(() => {
    if (!sampleDoc || !draft) return [];
    const trialDesign: Record<string, any> = {
      ...(draft.design?.[sampleDoc.id] || {}),
    };
    if (activeName) {
      trialDesign[settingKeyForTab] = activeName;
      // Clear conflicting inline overrides in preview so user sees their custom template faithfully
      if (templateTab === "backgrounds") {
        delete trialDesign.backgroundSpec;
        delete trialDesign.background;
      } else if (templateTab === "chapterHeaders") {
        delete trialDesign.chapterHeader;
        delete trialDesign.headerStyle;
      } else if (templateTab === "running") {
        if (runningKind === "header") delete trialDesign.runningHeader;
        else delete trialDesign.runningFooter;
      }
    }
    const trialState = {
      ...draft,
      design: {
        ...draft.design,
        [sampleDoc.id]: trialDesign,
      },
    };
    // Ensure at least 3 pages exist in preview when inspecting interior running headers/footers.
    const extraParts =
      previewSpread === "interior" && (sampleDoc.parts?.length || 0) < 10
        ? Array.from({ length: 12 }, (_, idx) => ({
            id: `preview-pad-${idx}`,
            body:
              "Sample continuation paragraph rendered in your live template preview so you can inspect verso and recto running headers, footers, margins, columns, and page backgrounds across a facing spread. ".repeat(
                2,
              ),
          }))
        : [];
    const previewDoc = {
      ...sampleDoc,
      parts: [...(sampleDoc.parts || []), ...extraParts],
      printVolume: vol,
      bookTitle: book?.title || draft.settings?.runningTitle || "",
      volumeTitle: volumes[vol] || "",
      firstFolio: previewSpread === "opener" ? 1 : 2,
    };
    try {
      const composed = compose(previewDoc, trialState).map((pg, idx) => ({
        ...pg,
        folio: (previewSpread === "opener" ? 1 : 2) + idx,
        owners: { [sampleDoc.id]: idx },
      }));
      if (previewSpread === "interior" && composed.length >= 3) {
        return composed.slice(1, 3);
      }
      return composed.slice(0, 2);
    } catch {
      return [];
    }
  }, [
    sampleDoc,
    draft,
    activeName,
    settingKeyForTab,
    templateTab,
    runningKind,
    previewSpread,
    vol,
    book?.title,
    volumes,
  ]);

  if (!book || !draft) return null;

  return (
    <div className="templates-studio">
      {/* LEFT SIDEBAR: Custom library */}
      <aside className="tpl-sidebar">
        <div className="tpl-tabs">
          {(
            [
              ["templates", "Page Templates", <LayoutTemplate key="t" />],
              ["backgrounds", "Backgrounds", <ImageIcon key="b" />],
              ["chapterHeaders", "Chapter Headers", <Heading key="c" />],
              ["running", "Headers & Footers", <PanelTop key="r" />],
            ] as Array<[TemplateStudioTab, string, React.ReactNode]>
          ).map(([id, label, icon]) => (
            <button
              key={id}
              className={templateTab === id ? "active" : ""}
              onClick={() => {
                setTemplateTab(id);
                setSelectedName("");
              }}
            >
              {icon}
              <span>{label}</span>
            </button>
          ))}
        </div>

        {templateTab === "running" && (
          <div className="pad-sm">
            <Segmented
              value={runningKind}
              onChange={(v) => {
                setRunningKind(v as "header" | "footer");
                setSelectedName("");
              }}
              options={[
                { value: "header", label: "Running Headers" },
                { value: "footer", label: "Running Footers" },
              ]}
            />
          </div>
        )}

        <div className="pad-sm tpl-create-bar">
          <input
            placeholder={
              templateTab === "templates"
                ? "New page template name…"
                : templateTab === "backgrounds"
                  ? "New background name…"
                  : templateTab === "chapterHeaders"
                    ? "New chapter header name…"
                    : runningKind === "header"
                      ? "New running header name…"
                      : "New running footer name…"
            }
            value={creatingName}
            onChange={(e) => setCreatingName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") createItem();
            }}
          />
          <button className="primary" onClick={createItem} title="Create custom item">
            <Plus /> Create
          </button>
        </div>

        <div className="tpl-list scroll">
          {itemNames.length === 0 ? (
            <div className="tpl-empty">
              <p>
                No custom{" "}
                {templateTab === "templates"
                  ? "page templates"
                  : templateTab === "backgrounds"
                    ? "backgrounds"
                    : templateTab === "chapterHeaders"
                      ? "chapter headers"
                      : runningKind === "header"
                        ? "running headers"
                        : "running footers"}{" "}
                yet.
              </p>
              <small>Type a name above and click Create to build your own from scratch.</small>
            </div>
          ) : (
            itemNames.map((name) => {
              const badges = countAssignments(name);
              return (
                <div
                  key={name}
                  className={`tpl-item ${activeName === name ? "active" : ""}`}
                  onClick={() => setSelectedName(name)}
                >
                  <div className="tpl-item-main">
                    <strong>{name}</strong>
                    {badges.length > 0 && (
                      <div className="tpl-badges">
                        {badges.slice(0, 3).map((b) => (
                          <span key={b} className="tpl-badge">
                            {b}
                          </span>
                        ))}
                        {badges.length > 3 && (
                          <span className="tpl-badge">+{badges.length - 3}</span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="tpl-item-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      className="ghost-sm"
                      title="Duplicate"
                      onClick={() => duplicateItem(name)}
                    >
                      <Copy />
                    </button>
                    <button
                      className="ghost-sm"
                      title="Delete"
                      onClick={() => deleteItem(name)}
                    >
                      <Trash2 />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* CENTER STAGE: Live preview + 1-click Apply To */}
      <section className="tpl-stage">
        <div className="tpl-stage-bar">
          <div className="row" style={{ gap: 8 }}>
            <small>Preview on:</small>
            <select
              aria-label="Preview work"
              value={sampleDoc?.id || ""}
              onChange={(e) => setPreviewDocId(e.target.value)}
            >
              {allDocs.map((d: any) => (
                <option key={d.id} value={d.id}>
                  {d.group ? `${d.group} · ` : ""}
                  {d.title}
                </option>
              ))}
            </select>
          </div>
          <Segmented
            value={previewSpread}
            onChange={(v) => setPreviewSpread(v as "opener" | "interior")}
            options={[
              { value: "opener", label: "Opener (p.1–2)" },
              { value: "interior", label: "Facing Spread (p.2–3)" },
            ]}
          />
        </div>

        {activeName && (
          <div className="tpl-apply-bar">
            <small className="apply-label">
              Apply <strong>{activeName}</strong> to:
            </small>
            <div className="row wrap-chips">
              <button
                className={draft.settings?.[settingKeyForTab] === activeName ? "primary" : "outline"}
                onClick={toggleApplyToEdition}
              >
                {draft.settings?.[settingKeyForTab] === activeName && <Check />} Whole Edition
              </button>
              {volumes.map((vName, vi) => {
                const on = draft.settings?.volumeStyles?.[vi]?.[settingKeyForTab] === activeName;
                return (
                  <button
                    key={vi}
                    className={on ? "primary" : "outline"}
                    onClick={() => toggleApplyToVolume(vi)}
                  >
                    {on && <Check />} {vName}
                  </button>
                );
              })}
              {sections.map((sec) => {
                const on = draft.settings?.sectionStyles?.[sec]?.[settingKeyForTab] === activeName;
                return (
                  <button
                    key={sec}
                    className={on ? "primary" : "outline"}
                    onClick={() => toggleApplyToSection(sec)}
                  >
                    {on && <Check />} {sec}
                  </button>
                );
              })}
              {sampleDoc && (
                <button
                  className={
                    draft.design?.[sampleDoc.id]?.[settingKeyForTab] === activeName
                      ? "primary"
                      : "outline"
                  }
                  onClick={toggleApplyToWork}
                >
                  {draft.design?.[sampleDoc.id]?.[settingKeyForTab] === activeName && <Check />}{" "}
                  Only "{sampleDoc.title.slice(0, 22)}"
                </button>
              )}
            </div>
          </div>
        )}

        <div className="tpl-canvas-wrap scroll">
          {previewPages.length > 0 ? (
            <div className="spread" style={{ width: "min(860px, 94%)" }}>
              {previewPages.map((pg: any, idx: number) => (
                <SpreadLeaf key={`${pg.folio}-${idx}`} page={pg} scale={1.35} readonly />
              ))}
            </div>
          ) : (
            <div className="tpl-empty">
              <p>Create or select a custom item on the left to preview it live.</p>
            </div>
          )}
        </div>
      </section>

      {/* RIGHT INSPECTOR: Custom visual builder */}
      <aside className="tpl-inspector scroll">
        {!activeItem ? (
          <div className="tpl-empty">
            <p>Nothing selected.</p>
            <button className="primary" onClick={createItem}>
              <Plus /> Create your first custom{" "}
              {templateTab === "templates"
                ? "template"
                : templateTab === "backgrounds"
                  ? "background"
                  : templateTab === "chapterHeaders"
                    ? "chapter header"
                    : runningKind}
            </button>
          </div>
        ) : templateTab === "backgrounds" ? (
          /* ── CUSTOM BACKGROUND BUILDER ── */
          <div className="panel-stack">
            <h3 className="tpl-head">
              <ImageIcon /> {activeName}
            </h3>

            <small className="section-head">Background Type</small>
            <Segmented
              value={activeItem.mode || "solid"}
              onChange={(mode) => patchActive({ mode }, "Background mode")}
              options={[
                { value: "solid", label: "Solid" },
                { value: "gradient", label: "Gradient" },
                { value: "image", label: "Image" },
                { value: "none", label: "None" },
              ]}
            />

            {(activeItem.mode === "solid" || activeItem.mode === "gradient") && (
              <>
                <SwatchPicker
                  label={activeItem.mode === "gradient" ? "Top Color" : "Fill Color"}
                  value={activeItem.color || "#f6f0e2"}
                  onChange={(color) => patchActive({ color }, "Background color")}
                />
                {activeItem.mode === "gradient" && (
                  <SwatchPicker
                    label="Bottom Color"
                    value={activeItem.gradientTo || "#e7dec8"}
                    onChange={(gradientTo) => patchActive({ gradientTo }, "Gradient bottom color")}
                  />
                )}
              </>
            )}

            {activeItem.mode === "image" && (
              <>
                <div className="row">
                  <button
                    className="primary"
                    disabled={uploadingBg}
                    onClick={() => bgFileRef.current?.click()}
                  >
                    <Upload /> {uploadingBg ? "Uploading…" : "Upload background image"}
                  </button>
                  <input
                    ref={bgFileRef}
                    hidden
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) =>
                      void handleUploadImage(e, (assetName) =>
                        patchActive({ mode: "image", image: assetName }, "Set background image"),
                      )
                    }
                  />
                </div>
                {allArtAssets.length > 0 && (
                  <>
                    <small className="section-head">Or Pick Existing Artwork</small>
                    <div className="bg-thumb-grid">
                      {allArtAssets.slice(0, 24).map((a) => (
                        <button
                          key={a}
                          type="button"
                          className={`bg-thumb ${activeItem.image === a ? "active" : ""}`}
                          title={a}
                          onClick={() =>
                            patchActive({ mode: "image", image: a }, "Pick background artwork")
                          }
                        >
                          <MediaImg src={mediaUrl(a)} />
                        </button>
                      ))}
                    </div>
                  </>
                )}
                <div className="scrub-grid">
                  <Scrubber
                    label="Opacity"
                    value={Number(activeItem.opacity ?? 0.35)}
                    min={0.05}
                    max={1}
                    step={0.05}
                    onStart={snapshotUndo}
                    onChange={(opacity) => patchActive({ opacity }, "Background opacity", false)}
                  />
                  <Scrubber
                    label="Zoom"
                    value={Number(activeItem.zoom ?? 1)}
                    min={1}
                    max={3}
                    step={0.05}
                    unit="×"
                    onStart={snapshotUndo}
                    onChange={(zoom) => patchActive({ zoom }, "Background zoom", false)}
                  />
                  <Scrubber
                    label="Pan X"
                    value={Number(activeItem.x ?? 0.5)}
                    min={0}
                    max={1}
                    step={0.02}
                    onStart={snapshotUndo}
                    onChange={(x) => patchActive({ x }, "Background pan X", false)}
                  />
                  <Scrubber
                    label="Pan Y"
                    value={Number(activeItem.y ?? 0.5)}
                    min={0}
                    max={1}
                    step={0.02}
                    onStart={snapshotUndo}
                    onChange={(y) => patchActive({ y }, "Background pan Y", false)}
                  />
                  <Scrubber
                    label="Bright"
                    value={Number(activeItem.brightness ?? 1)}
                    min={0.3}
                    max={2}
                    step={0.05}
                    onStart={snapshotUndo}
                    onChange={(brightness) =>
                      patchActive({ brightness }, "Background brightness", false)
                    }
                  />
                  <Scrubber
                    label="Saturate"
                    value={Number(activeItem.saturate ?? 1)}
                    min={0}
                    max={2}
                    step={0.05}
                    onStart={snapshotUndo}
                    onChange={(saturate) =>
                      patchActive({ saturate }, "Background saturation", false)
                    }
                  />
                </div>
              </>
            )}

            <small className="section-head">Readability Wash Overlay</small>
            <SwatchPicker
              label="Wash Tint"
              value={activeItem.wash || "#fffcf5"}
              onChange={(wash) => patchActive({ wash }, "Background wash color")}
            />
            <Scrubber
              label="Wash Opacity"
              value={Number(activeItem.washOpacity ?? 0)}
              min={0}
              max={0.95}
              step={0.05}
              onStart={snapshotUndo}
              onChange={(washOpacity) => patchActive({ washOpacity }, "Wash opacity", false)}
            />

            <small className="section-head">
              <Frame /> Page Border Frame
            </small>
            <Segmented
              value={activeItem.border || "none"}
              onChange={(border) => patchActive({ border }, "Page border style")}
              options={[
                { value: "none", label: "None" },
                { value: "single", label: "Single" },
                { value: "double", label: "Double" },
                { value: "inset", label: "Inset" },
              ]}
            />
            {activeItem.border && activeItem.border !== "none" && (
              <>
                <SwatchPicker
                  label="Border Color"
                  value={activeItem.borderColor || "#923f30"}
                  onChange={(borderColor) => patchActive({ borderColor }, "Border color")}
                />
                <div className="scrub-grid">
                  <Scrubber
                    label="Inset"
                    value={Number(activeItem.borderInset ?? 24)}
                    min={8}
                    max={64}
                    step={1}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(borderInset) => patchActive({ borderInset }, "Border inset", false)}
                  />
                  <Scrubber
                    label="Width"
                    value={Number(activeItem.borderWidth ?? 0.75)}
                    min={0.3}
                    max={6}
                    step={0.15}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(borderWidth) => patchActive({ borderWidth }, "Border width", false)}
                  />
                </div>
              </>
            )}

            <button
              className={activeItem.print !== false ? "active" : "outline"}
              onClick={() =>
                patchActive({ print: activeItem.print === false }, "Toggle print flood")
              }
            >
              {activeItem.print !== false ? "Printed in PDF export ✓" : "Screen proof only"}
            </button>
          </div>
        ) : templateTab === "chapterHeaders" ? (
          /* ── CUSTOM CHAPTER HEADER BUILDER ── */
          <div className="panel-stack">
            <h3 className="tpl-head">
              <Heading /> {activeName}
            </h3>

            <div className="row wrap-chips">
              <button
                className={activeItem.enabled !== false ? "active" : "outline"}
                onClick={() =>
                  patchActive({ enabled: activeItem.enabled === false }, "Toggle opener header")
                }
              >
                {activeItem.enabled !== false ? "Header Visible ✓" : "Header Hidden"}
              </button>
              <button
                className={activeItem.showKind !== false ? "active" : "outline"}
                onClick={() =>
                  patchActive({ showKind: activeItem.showKind === false }, "Toggle kind kicker")
                }
              >
                Kind Label
              </button>
              <button
                className={activeItem.topRule ? "active" : "outline"}
                onClick={() => patchActive({ topRule: !activeItem.topRule }, "Toggle top rule")}
              >
                Top Rule
              </button>
              <button
                className={activeItem.bottomRule ? "active" : "outline"}
                onClick={() =>
                  patchActive({ bottomRule: !activeItem.bottomRule }, "Toggle bottom rule")
                }
              >
                Bottom Rule
              </button>
            </div>

            <small className="section-head">Title Typography &amp; Position</small>
            <Segmented
              value={activeItem.titleAlign || "left"}
              onChange={(titleAlign) => patchActive({ titleAlign }, "Title align")}
              options={[
                { value: "left", label: "Left", icon: <AlignLeft /> },
                { value: "center", label: "Center", icon: <AlignCenter /> },
                { value: "right", label: "Right", icon: <AlignRight /> },
              ]}
            />
            <div className="font-pills">
              {allFonts.map((fn, i) => (
                <button
                  key={fn}
                  className={(activeItem.titleFont ?? 1) === i ? "active" : ""}
                  onClick={() => patchActive({ titleFont: i }, "Title font")}
                >
                  {fn.replace(/\.(ttf|otf)$/i, "").replace(/_/g, " ")}
                </button>
              ))}
            </div>
            <div className="scrub-grid">
              <Scrubber
                label="Title Pt"
                value={Number(activeItem.titleSize ?? 28)}
                min={12}
                max={64}
                step={1}
                unit=" pt"
                onStart={snapshotUndo}
                onChange={(titleSize) => patchActive({ titleSize }, "Title size", false)}
              />
              <Scrubber
                label="Top Drop"
                value={Number(activeItem.offsetY ?? 0)}
                min={0}
                max={240}
                step={2}
                unit=" pt"
                onStart={snapshotUndo}
                onChange={(offsetY) => patchActive({ offsetY }, "Title offset", false)}
              />
              <Scrubber
                label="Space Below"
                value={Number(activeItem.spaceAfter ?? 14)}
                min={0}
                max={72}
                step={2}
                unit=" pt"
                onStart={snapshotUndo}
                onChange={(spaceAfter) => patchActive({ spaceAfter }, "Space after header", false)}
              />
            </div>
            <SwatchPicker
              label="Title Color"
              value={activeItem.titleColor || draft.settings?.ink || defaults.ink}
              onChange={(titleColor) => patchActive({ titleColor }, "Title color")}
            />

            {activeItem.showKind !== false && (
              <>
                <small className="section-head">Kind Kicker</small>
                <div className="row">
                  <Segmented
                    value={activeItem.kindPosition || "above"}
                    onChange={(kindPosition) => patchActive({ kindPosition }, "Kind position")}
                    options={[
                      { value: "above", label: "Above Title" },
                      { value: "below", label: "Below Title" },
                    ]}
                  />
                  <button
                    className={activeItem.kindUppercase !== false ? "active" : "outline"}
                    onClick={() =>
                      patchActive(
                        { kindUppercase: activeItem.kindUppercase === false },
                        "Kind uppercase",
                      )
                    }
                  >
                    CAPS
                  </button>
                </div>
                <div className="scrub-grid">
                  <Scrubber
                    label="Kind Pt"
                    value={Number(activeItem.kindSize ?? 8)}
                    min={6}
                    max={18}
                    step={0.5}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(kindSize) => patchActive({ kindSize }, "Kind size", false)}
                  />
                  <Scrubber
                    label="Tracking"
                    value={Number(activeItem.kindTracking ?? 1.2)}
                    min={0}
                    max={5}
                    step={0.1}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(kindTracking) =>
                      patchActive({ kindTracking }, "Kind tracking", false)
                    }
                  />
                </div>
                <SwatchPicker
                  label="Kind Color"
                  value={activeItem.kindColor || draft.settings?.accent || defaults.accent}
                  onChange={(kindColor) => patchActive({ kindColor }, "Kind color")}
                />
              </>
            )}

            <small className="section-head">Rules &amp; Divider Ornament</small>
            <div className="scrub-grid">
              <Scrubber
                label="Rule Width"
                value={Number(activeItem.ruleWidthPct ?? 100)}
                min={10}
                max={100}
                step={2}
                unit="%"
                onStart={snapshotUndo}
                onChange={(ruleWidthPct) => patchActive({ ruleWidthPct }, "Rule width", false)}
              />
              <Scrubber
                label="Thickness"
                value={Number(activeItem.ruleThickness ?? 0.75)}
                min={0.25}
                max={6}
                step={0.15}
                unit=" pt"
                onStart={snapshotUndo}
                onChange={(ruleThickness) =>
                  patchActive({ ruleThickness }, "Rule thickness", false)
                }
              />
            </div>
            <SwatchPicker
              label="Rule / Ornament Color"
              value={activeItem.ruleColor || draft.settings?.accent || defaults.accent}
              onChange={(ruleColor) => patchActive({ ruleColor }, "Rule color")}
            />
            <div className="row">
              <input
                placeholder="Custom ornament (e.g. ✦ or — ❄ —)"
                value={activeItem.ornament || ""}
                onChange={(e) => patchActive({ ornament: e.target.value }, "Header ornament")}
              />
            </div>
            <div className="row wrap-chips">
              {ORNAMENTS.map((sym) => (
                <button
                  key={sym || "none"}
                  className={(activeItem.ornament || "") === sym ? "active" : "outline"}
                  onClick={() => patchActive({ ornament: sym }, "Set ornament")}
                >
                  {sym || "None"}
                </button>
              ))}
            </div>

            <small className="section-head">Header Background Banner</small>
            <div className="row">
              <SwatchPicker
                label="Banner Tint"
                value={activeItem.bannerColor || "#e8dfd0"}
                onChange={(bannerColor) => patchActive({ bannerColor }, "Header banner color")}
              />
              {activeItem.bannerColor && (
                <button
                  className="ghost-sm"
                  onClick={() => patchActive({ bannerColor: "" }, "Clear banner tint")}
                >
                  Clear
                </button>
              )}
            </div>
            <div className="row">
              <button className="outline" onClick={() => bannerFileRef.current?.click()}>
                <Upload /> Upload banner art
              </button>
              {activeItem.bannerImage && (
                <button
                  className="ghost-sm"
                  onClick={() => patchActive({ bannerImage: "" }, "Clear banner image")}
                >
                  Remove art
                </button>
              )}
              <input
                ref={bannerFileRef}
                hidden
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) =>
                  void handleUploadImage(e, (assetName) =>
                    patchActive({ bannerImage: assetName }, "Set header banner image"),
                  )
                }
              />
            </div>
            {(activeItem.bannerColor || activeItem.bannerImage) && (
              <div className="scrub-grid">
                <Scrubber
                  label="Banner Opacity"
                  value={Number(activeItem.bannerOpacity ?? 0.2)}
                  min={0.05}
                  max={1}
                  step={0.05}
                  onStart={snapshotUndo}
                  onChange={(bannerOpacity) =>
                    patchActive({ bannerOpacity }, "Banner opacity", false)
                  }
                />
                <Scrubber
                  label="Padding"
                  value={Number(activeItem.bannerPadding ?? 12)}
                  min={4}
                  max={40}
                  step={1}
                  unit=" pt"
                  onStart={snapshotUndo}
                  onChange={(bannerPadding) =>
                    patchActive({ bannerPadding }, "Banner padding", false)
                  }
                />
              </div>
            )}
          </div>
        ) : templateTab === "running" ? (
          /* ── CUSTOM RUNNING HEADER / FOOTER BUILDER ── */
          <div className="panel-stack">
            <h3 className="tpl-head">
              <PanelTop /> {activeName}
            </h3>

            <small className="section-head">Click a token to insert into active slot</small>
            <div className="row wrap-chips">
              {TOKENS.map((tok) => (
                <button
                  key={tok}
                  className="outline"
                  onClick={() => {
                    const cur = String(activeItem[focusedSlot] || "");
                    const next = cur ? `${cur} ${tok}` : tok;
                    patchActive({ preset: "custom", [focusedSlot]: next }, `Insert ${tok}`);
                  }}
                >
                  {tok}
                </button>
              ))}
            </div>

            <div className="running-grid">
              <small className="section-head">Verso (Left Page)</small>
              <div className="row">
                {(["versoLeft", "versoCenter", "versoRight"] as const).map((slotKey) => (
                  <input
                    key={slotKey}
                    className={focusedSlot === slotKey ? "slot-focused" : ""}
                    placeholder={slotKey.replace("verso", "")}
                    value={activeItem[slotKey] || ""}
                    onFocus={() => setFocusedSlot(slotKey)}
                    onChange={(e) =>
                      patchActive(
                        { preset: "custom", [slotKey]: e.target.value },
                        `Edit ${slotKey}`,
                      )
                    }
                  />
                ))}
              </div>
              <small className="section-head">Recto (Right Page)</small>
              <div className="row">
                {(["rectoLeft", "rectoCenter", "rectoRight"] as const).map((slotKey) => (
                  <input
                    key={slotKey}
                    className={focusedSlot === slotKey ? "slot-focused" : ""}
                    placeholder={slotKey.replace("recto", "")}
                    value={activeItem[slotKey] || ""}
                    onFocus={() => setFocusedSlot(slotKey)}
                    onChange={(e) =>
                      patchActive(
                        { preset: "custom", [slotKey]: e.target.value },
                        `Edit ${slotKey}`,
                      )
                    }
                  />
                ))}
              </div>
            </div>

            <small className="section-head">Typography &amp; Rule</small>
            <div className="font-pills">
              {allFonts.map((fn, i) => (
                <button
                  key={fn}
                  className={(activeItem.font ?? 0) === i ? "active" : ""}
                  onClick={() => patchActive({ font: i }, "Running font")}
                >
                  {fn.replace(/\.(ttf|otf)$/i, "").replace(/_/g, " ")}
                </button>
              ))}
            </div>
            <div className="scrub-grid">
              <Scrubber
                label="Size"
                value={Number(activeItem.size ?? (runningKind === "header" ? 7.5 : 9))}
                min={6}
                max={18}
                step={0.2}
                unit=" pt"
                onStart={snapshotUndo}
                onChange={(size) => patchActive({ size }, "Running size", false)}
              />
              <Scrubber
                label="Tracking"
                value={Number(activeItem.tracking ?? (runningKind === "header" ? 0.8 : 0))}
                min={0}
                max={4}
                step={0.1}
                unit=" pt"
                onStart={snapshotUndo}
                onChange={(tracking) => patchActive({ tracking }, "Running tracking", false)}
              />
              <Scrubber
                label="Rule Pt"
                value={Number(activeItem.ruleWidth ?? 0.55)}
                min={0.2}
                max={4}
                step={0.1}
                unit=" pt"
                onStart={snapshotUndo}
                onChange={(ruleWidth) => patchActive({ ruleWidth }, "Rule thickness", false)}
              />
            </div>

            <div className="row wrap-chips">
              <button
                className={activeItem.rule ? "active" : "outline"}
                onClick={() => patchActive({ rule: !activeItem.rule }, "Toggle rule")}
              >
                Rule Line
              </button>
              <button
                className={activeItem.uppercase ? "active" : "outline"}
                onClick={() => patchActive({ uppercase: !activeItem.uppercase }, "Toggle caps")}
              >
                UPPERCASE
              </button>
              {runningKind === "header" && (
                <button
                  className={activeItem.suppressOnOpener ? "active" : "outline"}
                  onClick={() =>
                    patchActive(
                      { suppressOnOpener: !activeItem.suppressOnOpener },
                      "Hide on opener",
                    )
                  }
                >
                  Hide on Chapter Opener
                </button>
              )}
            </div>

            <small className="section-head">Folio Number Format</small>
            <Segmented
              value={activeItem.folioStyle || "arabic"}
              onChange={(folioStyle) => patchActive({ folioStyle }, "Folio style")}
              options={[
                { value: "arabic", label: "1, 2, 3" },
                { value: "roman", label: "I, II, III" },
                { value: "roman-lower", label: "i, ii, iii" },
                { value: "none", label: "Hide" },
              ]}
            />

            <SwatchPicker
              label="Text Color"
              value={activeItem.color || draft.settings?.accent || defaults.accent}
              onChange={(color) => patchActive({ color }, "Running color")}
            />
            {activeItem.rule && (
              <SwatchPicker
                label="Rule Color"
                value={activeItem.ruleColor || draft.settings?.accent || defaults.accent}
                onChange={(ruleColor) => patchActive({ ruleColor }, "Running rule color")}
              />
            )}
          </div>
        ) : (
          /* ── CUSTOM PAGE TEMPLATE COMPOSER ── */
          <div className="panel-stack">
            <h3 className="tpl-head">
              <LayoutTemplate /> {activeName}
            </h3>

            <small className="section-head">Attach Your Custom Components</small>
            <div className="tpl-attach-grid">
              <label>
                <small>Background</small>
                <div className="row">
                  <select
                    value={activeItem.backgroundTemplate || ""}
                    onChange={(e) =>
                      patchActive(
                        { backgroundTemplate: e.target.value || null },
                        "Attach background",
                      )
                    }
                  >
                    <option value="">None / Inherit</option>
                    {Object.keys(backgrounds).map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                  <button
                    className="ghost-sm"
                    onClick={() => setTemplateTab("backgrounds")}
                    title="Create or edit backgrounds"
                  >
                    Edit →
                  </button>
                </div>
              </label>

              <label>
                <small>Chapter Header</small>
                <div className="row">
                  <select
                    value={activeItem.chapterHeaderTemplate || ""}
                    onChange={(e) =>
                      patchActive(
                        { chapterHeaderTemplate: e.target.value || null },
                        "Attach chapter header",
                      )
                    }
                  >
                    <option value="">Default / Inherit</option>
                    {Object.keys(chapterHeaders).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <button
                    className="ghost-sm"
                    onClick={() => setTemplateTab("chapterHeaders")}
                    title="Create or edit chapter headers"
                  >
                    Edit →
                  </button>
                </div>
              </label>

              <label>
                <small>Running Header</small>
                <div className="row">
                  <select
                    value={activeItem.runningHeaderTemplate || ""}
                    onChange={(e) =>
                      patchActive(
                        { runningHeaderTemplate: e.target.value || null },
                        "Attach running header",
                      )
                    }
                  >
                    <option value="">Default / Inherit</option>
                    {Object.keys(runningHeaders).map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                  <button
                    className="ghost-sm"
                    onClick={() => {
                      setRunningKind("header");
                      setTemplateTab("running");
                    }}
                  >
                    Edit →
                  </button>
                </div>
              </label>

              <label>
                <small>Running Footer</small>
                <div className="row">
                  <select
                    value={activeItem.runningFooterTemplate || ""}
                    onChange={(e) =>
                      patchActive(
                        { runningFooterTemplate: e.target.value || null },
                        "Attach running footer",
                      )
                    }
                  >
                    <option value="">Default / Inherit</option>
                    {Object.keys(runningFooters).map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                  <button
                    className="ghost-sm"
                    onClick={() => {
                      setRunningKind("footer");
                      setTemplateTab("running");
                    }}
                  >
                    Edit →
                  </button>
                </div>
              </label>
            </div>

            <small className="section-head">Typography &amp; Grid</small>
            <div className="font-pills">
              {allFonts.map((fn, i) => (
                <button
                  key={fn}
                  className={(activeItem.font ?? defaults.font) === i ? "active" : ""}
                  onClick={() => patchActive({ font: i }, "Template font")}
                >
                  {fn.replace(/\.(ttf|otf)$/i, "").replace(/_/g, " ")}
                </button>
              ))}
            </div>
            <div className="scrub-grid">
              <Scrubber
                label="Size"
                value={Number(activeItem.size ?? defaults.size)}
                min={7}
                max={32}
                step={0.2}
                unit=" pt"
                onStart={snapshotUndo}
                onChange={(size) => patchActive({ size }, "Template type size", false)}
              />
              <Scrubber
                label="Leading"
                value={Number(activeItem.leading ?? defaults.leading)}
                min={1.05}
                max={2.4}
                step={0.05}
                unit="×"
                onStart={snapshotUndo}
                onChange={(leading) => patchActive({ leading }, "Template leading", false)}
              />
              <Scrubber
                label="Margin"
                value={Number(activeItem.margin ?? defaults.margin)}
                min={18}
                max={120}
                step={1}
                unit=" pt"
                onStart={snapshotUndo}
                onChange={(margin) => patchActive({ margin }, "Template margin", false)}
              />
              <Scrubber
                label="Columns"
                value={Number(activeItem.columns ?? 1)}
                min={1}
                max={4}
                step={1}
                onStart={snapshotUndo}
                onChange={(columns) => patchActive({ columns }, "Template columns", false)}
              />
            </div>

            <small className="section-head">Flow &amp; Section Combining</small>
            <Segmented
              value={activeItem.start || "any"}
              onChange={(start) => patchActive({ start }, "Template start")}
              options={[
                { value: "any", label: "Fresh" },
                { value: "continuous", label: "Combine" },
                { value: "recto", label: "Recto" },
                { value: "verso", label: "Verso" },
              ]}
            />
            {activeItem.start === "continuous" && (
              <Segmented
                value={activeItem.sectionBreak || "ornament"}
                onChange={(sectionBreak) => patchActive({ sectionBreak }, "Combined break")}
                options={[
                  { value: "none", label: "None" },
                  { value: "space", label: "Space" },
                  { value: "ornament", label: "Rule" },
                  { value: "compact", label: "Subhead" },
                  { value: "heading", label: "Full" },
                ]}
              />
            )}

            <small className="section-head">Palette</small>
            <SwatchPicker
              label="Ink"
              value={activeItem.ink || draft.settings?.ink || defaults.ink}
              onChange={(ink) => patchActive({ ink }, "Template ink")}
            />
            <SwatchPicker
              label="Accent"
              value={activeItem.accent || draft.settings?.accent || defaults.accent}
              onChange={(accent) => patchActive({ accent }, "Template accent")}
            />
            <SwatchPicker
              label="Paper"
              value={activeItem.paper || draft.settings?.paper || defaults.paper}
              onChange={(paper) => patchActive({ paper }, "Template paper")}
            />

            {kinds.length > 0 && (
              <>
                <small className="section-head">Or Copy Into Kind Default</small>
                <div className="row wrap-chips">
                  {kinds.map((k) => (
                    <button
                      key={k}
                      className="outline"
                      onClick={() => {
                        patchTemplates({ [k]: structuredClone(activeItem) }, `Apply to kind ${k}`);
                        setToast(`Applied "${activeName}" as default for all ${k} works`);
                      }}
                    >
                      Set as {k} default
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
