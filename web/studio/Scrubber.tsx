import React, { useRef, useState } from "react";
import { RotateCcw } from "lucide-react";

type ScrubberProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  source?: string;
  onStart?: () => void;
  onChange: (value: number) => void;
  onReset?: () => void;
};

// Drag horizontally to scrub smoothly; use Arrow keys when focused; double-click or press Enter for exact entry.
export function Scrubber({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  source,
  onStart,
  onChange,
  onReset,
}: ScrubberProps) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const drag = useRef<{ x: number; start: number } | null>(null);
  const precision = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  const clamp = (n: number) =>
    Number(Math.max(min, Math.min(max, Math.round(n / step) * step)).toFixed(precision));

  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min || 1)) * 100));

  return (
    <div
      className="scrubber"
      tabIndex={editing ? -1 : 0}
      role="slider"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={`${value.toFixed(precision)}${unit}`}
      title="Drag horizontally or use Arrow keys · Shift for 5× · Enter/double-click to type"
      onKeyDown={(e) => {
        if (editing) return;
        const mult = e.shiftKey ? 5 : 1;
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          onStart?.();
          onChange(clamp(value + step * mult));
        } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          onStart?.();
          onChange(clamp(value - step * mult));
        } else if (e.key === "Home") {
          e.preventDefault();
          onStart?.();
          onChange(min);
        } else if (e.key === "End") {
          e.preventDefault();
          onStart?.();
          onChange(max);
        } else if (e.key === "Enter") {
          e.preventDefault();
          setText(String(Number(value.toFixed(precision))));
          setEditing(true);
        }
      }}
      onPointerDown={(e) => {
        if (editing || (e.target as HTMLElement).closest("button")) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        onStart?.();
        drag.current = { x: e.clientX, start: value };
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const dx = e.clientX - drag.current.x;
        const range = max - min;
        const factor = e.shiftKey ? 0.2 : 1;
        const next = clamp(drag.current.start + (dx / 160) * range * factor);
        if (next !== value) onChange(next);
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onDoubleClick={() => {
        setText(String(Number(value.toFixed(precision))));
        setEditing(true);
      }}
    >
      <div className="scrubber-fill" style={{ width: `${pct}%` }} />
      <span className="scrubber-label">
        {label}
        {source && source !== "Default" && (
          <i className="origin-dot" title={`Inherited from ${source}`}>
            {source[0]}
          </i>
        )}
      </span>
      {editing ? (
        <input
          className="scrubber-edit"
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            const parsed = Number(text);
            if (Number.isFinite(parsed)) {
              onStart?.();
              onChange(clamp(parsed));
            }
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") setEditing(false);
          }}
        />
      ) : (
        <span className="scrubber-val">
          {value.toFixed(precision)}
          {unit}
        </span>
      )}
      {onReset && source === "Work" && (
        <button
          className="scrubber-reset"
          title="Reset to inherited"
          aria-label={`Reset ${label}`}
          onClick={(e) => {
            e.stopPropagation();
            onStart?.();
            onReset();
          }}
        >
          <RotateCcw />
        </button>
      )}
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  source,
  onReset,
}: {
  options: Array<{ value: NoInfer<T>; label: string; icon?: React.ReactNode }>;
  value: T;
  onChange: (v: NoInfer<T>) => void;
  source?: string;
  onReset?: () => void;
}) {
  return (
    <div className="segmented-wrap">
      <div className="segmented" role="group">
        {options.map((opt) => (
          <button
            key={opt.value}
            className={value === opt.value ? "active" : ""}
            aria-pressed={value === opt.value}
            onClick={() => onChange(opt.value)}
            title={opt.label}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        ))}
      </div>
      {source && source !== "Default" && (
        <span className="origin-chip" title={`From ${source}`}>
          {source[0]}
          {onReset && source === "Work" && (
            <button className="ghost-sm" title="Reset to inherited" onClick={onReset}>
              ×
            </button>
          )}
        </span>
      )}
    </div>
  );
}

const SWATCHES = [
  "#253235",
  "#112e39",
  "#923f30",
  "#116c70",
  "#4c5c57",
  "#fffcf5",
  "#f4ebdc",
  "#e4eeeb",
];

export function SwatchPicker({
  label,
  value,
  onChange,
  source,
  onReset,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
  source?: string;
  onReset?: () => void;
}) {
  return (
    <div className="swatch-row">
      <span>
        {label}
        {source && source !== "Default" && (
          <i className="origin-dot" title={`Inherited from ${source}`}>
            {source[0]}
          </i>
        )}
      </span>
      <div className="swatches">
        {SWATCHES.map((hex) => (
          <button
            key={hex}
            className={value?.toLowerCase() === hex ? "swatch active" : "swatch"}
            style={{ background: hex }}
            title={hex}
            aria-label={`${label} ${hex}`}
            onClick={() => onChange(hex)}
          />
        ))}
        <label className="swatch custom" title="Custom color" style={{ background: value }}>
          <input
            type="color"
            value={value || "#253235"}
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
        {onReset && source === "Work" && (
          <button className="ghost-sm" title="Reset to inherited" onClick={onReset}>
            <RotateCcw />
          </button>
        )}
      </div>
    </div>
  );
}
