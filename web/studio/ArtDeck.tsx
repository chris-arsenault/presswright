import React, { useEffect, useRef, useState } from "react";
import {
  Columns2,
  Crop,
  FlipHorizontal2,
  Plus,
  RotateCcw,
  RotateCw,
  SplitSquareHorizontal,
  Star,
  Sun,
  Upload,
} from "lucide-react";
import { draw, style } from "../engine";
import { computeEffectivePpi } from "../preflight";
import { ContourEditor } from "../ContourEditor";
import { loadBitmap, mediaUrl, send, uploadAsset } from "../api";
import { config, request } from "../session";
import { useStudio } from "../store";
import { Scrubber, Segmented } from "./Scrubber";

function FramedPreview({
  asset,
  grade,
  aspect = 1.45,
}: {
  asset: string;
  grade: any;
  aspect?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    loadBitmap(asset)
      .then((img) => {
        if (live && ref.current) {
          const c = ref.current;
          const ctx = c.getContext("2d")!;
          ctx.clearRect(0, 0, c.width, c.height);
          draw(ctx, { type: "image", grade, x: 0, y: 0, w: c.width, h: c.height }, img);
        }
        img.close();
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [asset, grade]);
  const w = 148;
  const h = Math.max(76, Math.min(180, Math.round(w / Math.max(0.5, aspect))));
  return <canvas ref={ref} width={w} height={h} className="ab-canvas" />;
}

export function MediaImg({ src, alt = "", ...attrs }: any) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.visibility = "visible";
    if (!config) return;
    let objUrl = "";
    let closed = false;
    const obs = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      obs.disconnect();
      request(src)
        .then((r) => {
          if (!r.ok) throw Error();
          return r.blob();
        })
        .then((b) => {
          if (!closed) el.src = objUrl = URL.createObjectURL(b);
        })
        .catch(() => {
          el.style.visibility = "hidden";
        });
    });
    obs.observe(el);
    return () => {
      closed = true;
      obs.disconnect();
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [src]);
  return <img alt={alt} {...attrs} ref={ref} src={config ? undefined : src} />;
}

// Interactive SVG tone curve editor controlling grade.curve (samples in 0..1).
function ToneCurve({
  curve,
  onStart,
  onChange,
  onReset,
}: {
  curve?: number[];
  onStart: () => void;
  onChange: (samples: number[]) => void;
  onReset: () => void;
}) {
  const pts = curve && curve.length >= 2 ? curve : [0, 0.25, 0.5, 0.75, 1];
  const [drag, setDrag] = useState(-1);
  const w = 240;
  const h = 128;

  const coords = pts.map((v, i) => [
    (i / (pts.length - 1)) * w,
    (1 - Math.max(0, Math.min(1, v))) * h,
  ]);
  const pathD = coords.map(([x, y], i) => `${i ? "L" : "M"} ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");

  return (
    <div className="curve-box">
      <div className="row">
        <small>Tone curve</small>
        <button className="ghost-sm" onClick={onReset} title="Reset curve">
          <RotateCcw />
        </button>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="curve-svg"
        onPointerMove={(e) => {
          if (drag < 0) return;
          const r = e.currentTarget.getBoundingClientRect();
          const ny = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
          const next = pts.map((v, i) => (i === drag ? Number(ny.toFixed(3)) : v));
          onChange(next);
        }}
        onPointerUp={() => setDrag(-1)}
        onPointerCancel={() => setDrag(-1)}
      >
        {[0.25, 0.5, 0.75].map((g) => (
          <React.Fragment key={g}>
            <line x1={g * w} y1={0} x2={g * w} y2={h} stroke="#d7d2ca" strokeWidth={0.7} />
            <line x1={0} y1={g * h} x2={w} y2={g * h} stroke="#d7d2ca" strokeWidth={0.7} />
          </React.Fragment>
        ))}
        <line x1={0} y1={h} x2={w} y2={0} stroke="#c8c2b8" strokeDasharray="3 3" strokeWidth={0.9} />
        <path d={pathD} fill="none" stroke="#99482f" strokeWidth={2} />
        {coords.map(([x, y], i) => (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={5}
            fill={drag === i ? "#116c70" : "#99482f"}
            stroke="#fff"
            strokeWidth={1.6}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.currentTarget.ownerSVGElement!.setPointerCapture(e.pointerId);
              onStart();
              setDrag(i);
            }}
          />
        ))}
      </svg>
    </div>
  );
}

// Interactive local dodge/burn radial brush canvas driving grade.local.
function LocalDodgeBurn({
  asset,
  grade,
  onStart,
  onChange,
}: {
  asset: string;
  grade: any;
  onStart: () => void;
  onChange: (local: any[]) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const spots: Array<{ x: number; y: number; radius: number; amount: number }> = grade.local || [];
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [brushMode, setBrushMode] = useState<"dodge" | "burn">("dodge");
  const [dragIdx, setDragIdx] = useState(-1);

  useEffect(() => {
    let live = true;
    loadBitmap(asset)
      .then((img) => {
        if (live && ref.current) {
          const c = ref.current;
          const ctx = c.getContext("2d")!;
          ctx.clearRect(0, 0, c.width, c.height);
          draw(ctx, { type: "image", grade, x: 0, y: 0, w: c.width, h: c.height }, img);
        }
        img.close();
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [asset, grade]);

  const active = spots[selectedIdx];

  return (
    <div className="dodge-box">
      <div className="row">
        <small>Local dodge &amp; burn</small>
        <Segmented
          value={brushMode}
          onChange={setBrushMode}
          options={[
            { value: "dodge", label: "Dodge +" },
            { value: "burn", label: "Burn −" },
          ]}
        />
      </div>
      <div className="dodge-stage">
        <canvas ref={ref} width={260} height={175} />
        <svg
          viewBox="0 0 260 175"
          onClick={(e) => {
            if (dragIdx >= 0) return;
            const r = e.currentTarget.getBoundingClientRect();
            const nx = Number(((e.clientX - r.left) / r.width).toFixed(3));
            const ny = Number(((e.clientY - r.top) / r.height).toFixed(3));
            onStart();
            const next = [
              ...spots,
              { x: nx, y: ny, radius: 0.22, amount: brushMode === "dodge" ? 0.35 : -0.35 },
            ];
            onChange(next);
            setSelectedIdx(next.length - 1);
          }}
          onPointerMove={(e) => {
            if (dragIdx < 0) return;
            const r = e.currentTarget.getBoundingClientRect();
            const nx = Math.max(0, Math.min(1, Number(((e.clientX - r.left) / r.width).toFixed(3))));
            const ny = Math.max(0, Math.min(1, Number(((e.clientY - r.top) / r.height).toFixed(3))));
            onChange(spots.map((s, i) => (i === dragIdx ? { ...s, x: nx, y: ny } : s)));
          }}
          onPointerUp={() => setDragIdx(-1)}
          onPointerCancel={() => setDragIdx(-1)}
        >
          {spots.map((s, i) => (
            <g key={i}>
              <circle
                cx={s.x * 260}
                cy={s.y * 175}
                r={s.radius * 175}
                fill={s.amount >= 0 ? "#ffffff22" : "#00000028"}
                stroke={i === selectedIdx ? "#116c70" : "#ffffffbb"}
                strokeWidth={i === selectedIdx ? 2 : 1.2}
                strokeDasharray="4 2"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.ownerSVGElement!.setPointerCapture(e.pointerId);
                  onStart();
                  setSelectedIdx(i);
                  setDragIdx(i);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onStart();
                  onChange(spots.filter((_, n) => n !== i));
                }}
              />
            </g>
          ))}
        </svg>
      </div>
      {active && (
        <div className="scrub-grid">
          <Scrubber
            label="Strength"
            value={active.amount}
            min={-1}
            max={1}
            step={0.05}
            onStart={onStart}
            onChange={(amount) =>
              onChange(spots.map((s, i) => (i === selectedIdx ? { ...s, amount } : s)))
            }
          />
          <Scrubber
            label="Radius"
            value={active.radius}
            min={0.05}
            max={0.8}
            step={0.02}
            onStart={onStart}
            onChange={(radius) =>
              onChange(spots.map((s, i) => (i === selectedIdx ? { ...s, radius } : s)))
            }
          />
        </div>
      )}
      <small>Click image to place · drag to move · right-click to remove</small>
    </div>
  );
}

function SplitWipe({ asset, grade }: { asset: string; grade: any }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [split, setSplit] = useState(0.5);

  useEffect(() => {
    let live = true;
    loadBitmap(asset)
      .then((img) => {
        if (live && ref.current) {
          const c = ref.current;
          const ctx = c.getContext("2d")!;
          ctx.clearRect(0, 0, c.width, c.height);
          const rawGrade = {
            zoom: grade.zoom,
            x: grade.x,
            y: grade.y,
            rotate: grade.rotate,
            flip: grade.flip,
          };
          for (const g of [rawGrade, grade]) {
            ctx.save();
            if (g === grade) {
              ctx.beginPath();
              ctx.rect(c.width * split, 0, c.width, c.height);
              ctx.clip();
            }
            draw(ctx, { type: "image", grade: g, w: c.width, h: c.height, x: 0, y: 0 }, img);
            ctx.restore();
          }
          ctx.strokeStyle = "#fff";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(c.width * split, 0);
          ctx.lineTo(c.width * split, c.height);
          ctx.stroke();
        }
        img.close();
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [asset, grade, split]);

  return (
    <div
      className="split-wipe"
      onPointerMove={(e) => {
        if (e.buttons !== 1) return;
        const r = e.currentTarget.getBoundingClientRect();
        setSplit(Math.max(0.02, Math.min(0.98, (e.clientX - r.left) / r.width)));
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const r = e.currentTarget.getBoundingClientRect();
        setSplit(Math.max(0.02, Math.min(0.98, (e.clientX - r.left) / r.width)));
      }}
    >
      <canvas ref={ref} width={280} height={186} />
      <span className="split-tag left">Original</span>
      <span className="split-tag right">Graded</span>
    </div>
  );
}

export function ArtDeck({ activePage }: { activePage: any }) {
  const {
    book,
    draft,
    docId,
    selectedSlot,
    auditionAsset,
    cropMode,
    assetDimensions,
    setSelectedSlot,
    setAuditionAsset,
    setCropMode,
    patchDoc,
    snapshotUndo,
    setToast,
  } = useStudio();

  const [mode, setMode] = useState<"grade" | "curves" | "dodge" | "contour" | "ab">("grade");
  const [splitOn, setSplitOn] = useState(false);
  const [compareB, setCompareB] = useState("");
  const [contourNotice, setContourNotice] = useState(false);
  const [fullResOpen, setFullResOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const doc = book?.docs?.[docId];
  if (!doc) return null;
  const t = style(doc, draft);

  const slots = [
    { id: "lead", label: "Lead" },
    ...doc.slots
      .filter((s: any, i: number) => i > 0 || s.role === "inline")
      .map((s: any) => ({ id: s.id, label: s.id })),
  ];

  const activeAsset =
    auditionAsset ||
    (selectedSlot === "lead"
      ? t.image || doc.slots[0]?.asset || doc.art[0]
      : t.images?.[selectedSlot] || doc.slots.find((s: any) => s.id === selectedSlot)?.asset) ||
    "";

  const candidates = Array.from(
    new Set<string>([
      ...(doc.slots.find(
        (o: any, i: number) => o.id === selectedSlot || (i === 0 && selectedSlot === "lead"),
      )?.candidates || doc.art || []),
      ...(t.candidates || []),
    ]),
  );

  const grade = {
    ...t.treatment,
    ...t.frames?.[selectedSlot],
    ...(t.slotFrames?.[selectedSlot]?.[activeAsset] || t.frame?.[activeAsset]),
  };

  const frameOp = activePage?.ops?.find(
    (o: any) => o.type === "image" && o.slot === selectedSlot && o.owner === docId,
  );

  function setGrade(values: Record<string, any>, pushUndo = false) {
    if (!activeAsset) return;
    patchDoc(
      docId,
      { slotFrames: { [selectedSlot]: { [activeAsset]: values } } },
      "Grade artwork",
      pushUndo,
    );
  }

  function selectCandidate(k: string) {
    const prevAsset =
      selectedSlot === "lead" ? t.image || doc.slots[0]?.asset : t.images?.[selectedSlot];
    if (prevAsset && prevAsset !== k && t.placements?.[selectedSlot]?.contour?.length) {
      setContourNotice(true);
    }
    patchDoc(
      docId,
      selectedSlot === "lead" ? { image: k } : { images: { [selectedSlot]: k } },
      "Select artwork",
    );
    setAuditionAsset("");
  }

  const dims = activeAsset ? assetDimensions[activeAsset] : undefined;
  const ppi =
    frameOp && dims
      ? computeEffectivePpi(
          frameOp,
          dims.width,
          dims.height,
          Number(t.ppiBySlot?.[selectedSlot] ?? t.ppi ?? 300),
        )
      : null;
  const effectiveCompareB =
    compareB && candidates.includes(compareB)
      ? compareB
      : candidates.find((c) => c !== activeAsset) || activeAsset;
  const gradeB = {
    ...t.treatment,
    ...t.frames?.[selectedSlot],
    ...(t.slotFrames?.[selectedSlot]?.[effectiveCompareB] || t.frame?.[effectiveCompareB]),
  };
  const slotPlacement = t.placements?.[selectedSlot] || {};
  const protectedAreas: number[][] = t.metadata?.[activeAsset]?.protectedAreas || [];

  async function onUploadFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    const assetName = `${crypto.randomUUID().slice(0, 8)}-${f.name.replace(/[^A-Za-z0-9._-]/g, "_")}`;
    try {
      await uploadAsset("art", assetName, f);
      patchDoc(
        docId,
        {
          candidates: [...candidates, assetName],
          ...(selectedSlot === "lead" ? { image: assetName } : { images: { [selectedSlot]: assetName } }),
        },
        "Upload artwork",
      );
      setToast("Artwork uploaded");
    } catch (err: any) {
      setToast(err.message || String(err));
    }
  }

  async function fetchFromYarnomancy(asset: string) {
    try {
      await send("fetch_art", { asset });
      setToast(`Fetched ${asset}`);
    } catch (err: any) {
      setToast(err.message || String(err));
    }
  }

  return (
    <div className="panel-stack">
      <div className="row">
        <Segmented
          value={selectedSlot}
          onChange={setSelectedSlot}
          options={slots.map((s) => ({ value: s.id, label: s.label }))}
        />
        <button className="outline" title="Upload artwork" onClick={() => fileRef.current?.click()}>
          <Upload />
        </button>
        <input
          ref={fileRef}
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={onUploadFile}
        />
      </div>

      {/* Keyboard-navigable & hover-live candidate filmstrip */}
      {candidates.length > 0 && (
        <div
          className="filmstrip"
          tabIndex={0}
          onMouseLeave={() => setAuditionAsset("")}
          onKeyDown={(e) => {
            const idx = candidates.indexOf(activeAsset);
            if (e.key === "ArrowRight") {
              e.preventDefault();
              setAuditionAsset(candidates[(idx + 1) % candidates.length]);
            }
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              setAuditionAsset(candidates[(idx - 1 + candidates.length) % candidates.length]);
            }
            if (e.key === "Enter" && auditionAsset) {
              e.preventDefault();
              selectCandidate(auditionAsset);
            }
            if (e.key === "Escape") setAuditionAsset("");
          }}
        >
          {candidates.map((k, i) => (
            <button
              key={k}
              className={`thumb ${k === activeAsset ? "active" : ""}`}
              onMouseEnter={() => setAuditionAsset(k)}
              onClick={() => selectCandidate(k)}
              title={`${k} · hover or arrow keys audition, click/Enter commits`}
            >
              <MediaImg src={mediaUrl(k)} />
              <span>{t.favorites?.[k] ? "★" : i + 1}</span>
            </button>
          ))}
        </div>
      )}

      {contourNotice && (
        <div className="warn-line">
          <span>Artwork replaced while custom contour is active.</span>
          <button
            className="ghost-sm"
            onClick={() => {
              patchDoc(docId, { placements: { [selectedSlot]: { contour: null } } }, "Clear contour");
              setContourNotice(false);
            }}
          >
            Reset
          </button>
          <button
            className="ghost-sm"
            onClick={() => {
              setMode("contour");
              setContourNotice(false);
            }}
          >
            Retrace
          </button>
        </div>
      )}

      {activeAsset && ppi && (
        <div className="row ppi-bar">
          <small className={ppi.ok ? "ppi-ok" : "ppi-warn"}>
            Effective PPI: {ppi.ppiX}×{ppi.ppiY} (min {ppi.threshold})
          </small>
          <button className="ghost-sm" onClick={() => setFullResOpen(!fullResOpen)}>
            {fullResOpen ? "Hide original" : "Inspect full-res"}
          </button>
        </div>
      )}

      {fullResOpen && activeAsset && (
        <div className="fullres-box">
          <MediaImg src={mediaUrl(activeAsset, "art")} />
          <small>
            Original art · {dims ? `${dims.width}×${dims.height} px` : activeAsset}
          </small>
        </div>
      )}

      {activeAsset ? (
        <>
          <div className="row">
            <button
              className={cropMode ? "primary" : "outline"}
              onClick={() => setCropMode(!cropMode)}
            >
              <Crop /> {cropMode ? "Done crop" : "Crop on spread"}
            </button>
            <button
              className={splitOn ? "active" : ""}
              title="Before/After wipe"
              onClick={() => setSplitOn(!splitOn)}
            >
              <SplitSquareHorizontal />
            </button>
            <button
              className={t.favorites?.[activeAsset] ? "active" : ""}
              title="Favorite candidate"
              onClick={() =>
                patchDoc(docId, { favorites: { [activeAsset]: !t.favorites?.[activeAsset] } }, "Favorite art")
              }
            >
              <Star />
            </button>
            <button
              title="Rotate 90°"
              onClick={() => setGrade({ rotate: ((grade.rotate || 0) + 90) % 360 }, true)}
            >
              <RotateCw />
            </button>
            <button
              title="Flip"
              onClick={() => setGrade({ flip: !grade.flip }, true)}
            >
              <FlipHorizontal2 />
            </button>
            <button
              title="Reset grade & crop"
              onClick={() =>
                patchDoc(docId, { slotFrames: { [selectedSlot]: { [activeAsset]: null } } }, "Reset artwork")
              }
            >
              <RotateCcw />
            </button>
          </div>

          {splitOn && <SplitWipe asset={activeAsset} grade={grade} />}

          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: "grade", label: "Light", icon: <Sun /> },
              { value: "curves", label: "Curve" },
              { value: "dodge", label: "Local" },
              { value: "contour", label: "Wrap" },
              { value: "ab", label: "A/B", icon: <Columns2 /> },
            ]}
          />

          {mode === "grade" && (
            <div className="scrub-grid">
              <Scrubber label="Zoom" value={grade.zoom ?? 1} min={1} max={6} step={0.05} unit="×" onStart={snapshotUndo} onChange={(zoom) => setGrade({ zoom })} />
              <Scrubber label="Exposure" value={grade.exposure ?? 0} min={-3} max={3} step={0.05} onStart={snapshotUndo} onChange={(exposure) => setGrade({ exposure })} />
              <Scrubber label="Contrast" value={grade.contrast ?? 1} min={0.2} max={2} step={0.05} onStart={snapshotUndo} onChange={(contrast) => setGrade({ contrast })} />
              <Scrubber label="Temp" value={grade.temperature ?? 0} min={-1} max={1} step={0.05} onStart={snapshotUndo} onChange={(temperature) => setGrade({ temperature })} />
              <Scrubber label="Tint" value={grade.tint ?? 0} min={-1} max={1} step={0.05} onStart={snapshotUndo} onChange={(tint) => setGrade({ tint })} />
              <Scrubber label="Shadows" value={grade.shadows ?? 0} min={-1} max={1} step={0.05} onStart={snapshotUndo} onChange={(shadows) => setGrade({ shadows })} />
              <Scrubber label="Highlights" value={grade.highlights ?? 0} min={-1} max={1} step={0.05} onStart={snapshotUndo} onChange={(highlights) => setGrade({ highlights })} />
              <Scrubber label="Saturate" value={grade.saturate ?? 1} min={0} max={3} step={0.05} onStart={snapshotUndo} onChange={(saturate) => setGrade({ saturate })} />
              <Scrubber label="Hue" value={grade.hue ?? 0} min={-180} max={180} step={1} unit="°" onStart={snapshotUndo} onChange={(hue) => setGrade({ hue })} />
              <Scrubber label="Sharpen" value={grade.sharpen ?? 0} min={0} max={2} step={0.05} onStart={snapshotUndo} onChange={(sharpen) => setGrade({ sharpen })} />
              <Scrubber label="Opacity" value={grade.opacity ?? 1} min={0} max={1} step={0.05} onStart={snapshotUndo} onChange={(opacity) => setGrade({ opacity })} />
            </div>
          )}

          {mode === "curves" && (
            <ToneCurve
              curve={grade.curve}
              onStart={snapshotUndo}
              onChange={(curve) => setGrade({ curve })}
              onReset={() => setGrade({ curve: null }, true)}
            />
          )}

          {mode === "dodge" && (
            <LocalDodgeBurn
              asset={activeAsset}
              grade={grade}
              onStart={snapshotUndo}
              onChange={(local) => setGrade({ local })}
            />
          )}

          {mode === "contour" && (
            <div className="panel-stack">
              <small className="section-head">Placement Mode</small>
              <div className="row wrap-chips">
                {(selectedSlot === "lead"
                  ? (["block", "left", "right", "inner", "outer", "inset", "margin", "plate", "bleed", "background", "crossover", "none"] as const)
                  : (["block", "left", "right", "inner", "outer", "plate"] as const)
                ).map((wMode) => {
                  const curMode = selectedSlot === "lead" ? t.wrap || "block" : slotPlacement.wrap || "block";
                  return (
                    <button
                      key={wMode}
                      className={curMode === wMode ? "active" : "outline"}
                      onClick={() =>
                        selectedSlot === "lead"
                          ? patchDoc(docId, { wrap: wMode }, `Wrap ${wMode}`)
                          : patchDoc(docId, { placements: { [selectedSlot]: { wrap: wMode } } }, `Slot wrap ${wMode}`)
                      }
                    >
                      {wMode}
                    </button>
                  );
                })}
              </div>

              <small className="section-head">Wrap Clearance &amp; Offsets</small>
              <div className="scrub-grid">
                <Scrubber
                  label="Clearance"
                  value={Number(slotPlacement.clearance ?? 10)}
                  min={0}
                  max={48}
                  step={1}
                  unit=" pt"
                  onStart={snapshotUndo}
                  onChange={(clearance) =>
                    patchDoc(docId, { placements: { [selectedSlot]: { clearance } } }, "Wrap clearance", false)
                  }
                />
                {(["top", "right", "bottom", "left"] as const).map((edge) => (
                  <Scrubber
                    key={edge}
                    label={edge}
                    value={Number(slotPlacement.offsets?.[edge] ?? slotPlacement.clearance ?? 10)}
                    min={0}
                    max={48}
                    step={1}
                    unit=" pt"
                    onStart={snapshotUndo}
                    onChange={(v) =>
                      patchDoc(
                        docId,
                        { placements: { [selectedSlot]: { offsets: { [edge]: v } } } },
                        `Offset ${edge}`,
                        false,
                      )
                    }
                  />
                ))}
              </div>

              {frameOp ? (
                <ContourEditor
                  frame={frameOp}
                  load={loadBitmap}
                  save={(patch: any) =>
                    patchDoc(docId, { placements: { [selectedSlot]: patch } }, "Edit wrap contour")
                  }
                />
              ) : (
                <p className="muted">Select a visible image frame on the spread to trace or shape its wrap contour.</p>
              )}

              <small className="section-head">Protected Areas ({protectedAreas.length})</small>
              <div className="row">
                <button
                  className="outline"
                  onClick={() =>
                    patchDoc(
                      docId,
                      {
                        metadata: {
                          [activeAsset]: {
                            protectedAreas: [...protectedAreas, [0.25, 0.25, 0.5, 0.5]],
                          },
                        },
                      },
                      "Add protected area",
                    )
                  }
                >
                  <Plus /> Protect center region
                </button>
                {protectedAreas.length > 0 && (
                  <button
                    className="ghost-sm"
                    onClick={() =>
                      patchDoc(
                        docId,
                        { metadata: { [activeAsset]: { protectedAreas: [] } } },
                        "Clear protected areas",
                      )
                    }
                  >
                    Clear
                  </button>
                )}
              </div>
              {t.renditions?.[selectedSlot]?.[activeAsset] && (
                <small>Registered rendition: {t.renditions[selectedSlot][activeAsset]}</small>
              )}
            </div>
          )}

          {mode === "ab" && (
            <div className="ab-grid">
              <div className="ab-card">
                <small>Active · A</small>
                <FramedPreview
                  asset={activeAsset}
                  grade={grade}
                  aspect={frameOp ? frameOp.w / Math.max(1, frameOp.h) : 1.45}
                />
              </div>
              <div className="ab-card">
                <small>Compare · B</small>
                <FramedPreview
                  asset={effectiveCompareB}
                  grade={gradeB}
                  aspect={frameOp ? frameOp.w / Math.max(1, frameOp.h) : 1.45}
                />
                <div className="ab-picks">
                  {candidates.map((c, i) => (
                    <button
                      key={c}
                      className={effectiveCompareB === c ? "active" : ""}
                      onClick={() => setCompareB(c)}
                    >
                      {i + 1}
                    </button>
                  ))}
                </div>
                {effectiveCompareB !== activeAsset && (
                  <button className="primary" onClick={() => selectCandidate(effectiveCompareB)}>
                    Switch to B
                  </button>
                )}
              </div>
            </div>
          )}

          {book.edition && (
            <button className="outline" onClick={() => fetchFromYarnomancy(activeAsset)}>
              <Plus /> Fetch original from Yarnomancy
            </button>
          )}
        </>
      ) : (
        <p className="muted">No artwork in this slot yet. Upload a candidate above.</p>
      )}
    </div>
  );
}
