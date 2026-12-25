import React, { useState } from "react";
import { style, styleSources } from "./engine";
const properties = [
  "font",
  "size",
  "leading",
  "titleSize",
  "ink",
  "accent",
  "paper",
  "printPaper",
  "background",
  "margin",
  "indent",
  "gap",
  "grid",
  "align",
  "noteMode",
  "wrap",
  "height",
  "start",
  "form",
  "columns",
  "channel",
  "repeatHeading",
  "suppressOpener",
  "minimumSize",
  "features",
  "axes",
];
export function Inheritance({ book, s, id, act }: any) {
  const [scope, select] = useState("Template"),
    [keys, check] = useState(["size", "leading"]);
  const d = book.docs[id],
    vol = s.orders.findIndex((l: string[]) => l.includes(id));
  const template = s.design[id]?.template || d.kind;
  const group = d.group_id || d.group;
  const t = style(d, s),
    sources = styleSources(d, s);
  const patch = Object.fromEntries(
    keys.filter((k) => t[k] !== undefined).map((k) => [k, t[k]]),
  );
  const reset = Object.fromEntries(keys.map((k) => [k, null]));
  const update: any =
    scope === "Template"
      ? { templates: { [template]: patch } }
      : scope === "Section"
        ? { settings: { sectionStyles: { [group]: patch } } }
        : scope === "Volume"
          ? { settings: { volumeStyles: { [vol]: patch } } }
          : { settings: patch };
  const state = structuredClone({
    settings: s.settings,
    templates: s.templates,
    design: s.design,
    orders: s.orders,
  });
  if (scope === "Section")
    (state.settings.sectionStyles ??= {})[group] = {
      ...state.settings.sectionStyles[group],
      ...patch,
    };
  if (scope === "Volume")
    (state.settings.volumeStyles ??= {})[vol] = {
      ...state.settings.volumeStyles[vol],
      ...patch,
    };
  if (scope === "Template")
    state.templates[template] = { ...state.templates[template], ...patch };
  if (scope === "Publication") Object.assign(state.settings, patch);
  const affected = Object.values(book.docs).filter((doc: any) => {
    const a = style(doc, s),
      b = style(doc, state);
    return keys.some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  }) as any[];
  const locked = affected.filter((doc) => s.design[doc.id]?.locked);
  return (
    <details>
      <summary>Inheritance & propagation</summary>
      <p>
        Choose the properties to share. Their current source appears alongside
        each one.
      </p>
      {properties
        .filter((k) => t[k] !== undefined)
        .map((k) => (
          <label key={k}>
            {k} <small>{sources[k]}</small>
            <input
              type="checkbox"
              checked={keys.includes(k)}
              onChange={() =>
                check(
                  keys.includes(k) ? keys.filter((x) => x !== k) : [...keys, k],
                )
              }
            />
          </label>
        ))}
      <button
        disabled={!keys.some((k) => sources[k] === "Work")}
        onClick={() =>
          act("apply_change_set", {
            id,
            changes: [{ id, patch: reset }],
            label: "Restore inheritance",
          })
        }
      >
        Reset selected overrides
      </button>
      <label>
        Share with
        <select value={scope} onChange={(e) => select(e.target.value)}>
          {[
            "Template",
            ...(group ? ["Section"] : []),
            "Volume",
            "Publication",
          ].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      <p>
        {scope === "Template"
          ? template
          : scope === "Section"
            ? group
            : scope === "Volume"
              ? (s.volumes || book.volumes)[vol]
              : book.title}{" "}
        · {affected.length} works change
      </p>
      {affected.slice(0, 4).map((doc) => (
        <small key={doc.id} style={{ display: "block" }}>
          {doc.title}
        </small>
      ))}
      {locked.length > 0 && <p>{locked.length} locked works would change.</p>}
      <button
        className="primary"
        disabled={!keys.length || locked.length > 0}
        onClick={() =>
          act("apply_change_set", {
            ...update,
            label: "Share " + keys.join(", ") + " with " + scope,
          })
        }
      >
        Share properties
      </button>
    </details>
  );
}
