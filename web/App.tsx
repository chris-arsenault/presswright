import { advance } from "./engine";
import { promote } from "./templates";
import { QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
const queries = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 30000 } },
});
const useWorkspace = create<{
  collapsed: string[];
  selected: string[];
  toggle: (key: "collapsed" | "selected", id: string) => void;
  clear: () => void;
}>((set) => ({
  collapsed: [],
  selected: [],
  toggle: (key, id) =>
    set((s) => ({
      ...s,
      [key]: s[key].includes(id)
        ? s[key].filter((v) => v !== id)
        : [...s[key], id],
    })),
  clear: () => set({ selected: [] }),
}));
import { hit } from "./geometry";
import { suggestions } from "./bindings";
import { draw, graphemes, crop, bindDocument } from "./engine";
import { Inheritance } from "./Inheritance";
import { ContourEditor } from "./ContourEditor";
import { jacket, endpaper } from "./cover";
import { describe } from "./typography";
import { parse } from "opentype.js/dist/opentype.mjs";
import React, { useState as use, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Feather,
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
  MessageSquare,
  ArrowUpRight,
  BookOpen,
  Layers,
  Images,
  Printer,
  Check,
  Minus,
  Plus,
  PanelLeft,
  PanelRight,
  Send,
  Maximize,
  Scan,
  Lock,
  Unlock,
  History,
  ArrowUp,
  ArrowDown,
  FileText,
  RotateCcw,
  Pin,
} from "lucide-react";
import { init, names, paint, displayText, style } from "./engine";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "./style.css";
import { upload, connect, config, signIn, signOut, request } from "./session";
window.addEventListener("signin", () => signIn(), { once: true });
const publication = new URLSearchParams(location.search).get("publication");
const api = (op: string, args: any = {}): Promise<any> =>
  [
    "studio",
    "state",
    "read_jobs",
    "list_assets",
    "read_review_findings",
  ].includes(op)
    ? queries.fetchQuery({
        queryKey: [publication, op, args],
        queryFn: () => send(op, args),
      })
    : send(op, args);
const send = async (op: string, args = {}) => {
  let payload = JSON.stringify({ ...args, publication });
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (config?.staging && new Blob([payload]).size >= 700 * 1024) {
    const ticket = await request("/manifest", { method: "POST" });
    if (!ticket.ok) throw Error("Manifest staging unavailable");
    const { url, token } = await ticket.json();
    const sent = await fetch(url, {
      method: "PUT",
      body: payload,
      headers,
      credentials: "omit",
      redirect: "error",
    });
    if (!sent.ok) throw Error("Manifest upload failed");
    payload = JSON.stringify({ presswrightManifest: token });
  }
  const res = await request("/api/" + op, {
    method: "POST",
    headers,
    body: payload,
  });
  let v = await res.json();
  if (config?.staging && v.presswrightTransfer) {
    const download = await fetch(v.presswrightTransfer, {
      credentials: "omit",
      redirect: "error",
    });
    if (!download.ok) throw Error("Snapshot transfer failed");
    v = await download.json();
  }
  if (v.error) throw Error(v.error);
  return v;
};
let book: any, initial: any, sentBook: any;
const worker = new Worker(new URL("./layout.worker.ts", import.meta.url), {
  type: "module",
});
const url = (k: string) =>
  "/media/" + publication + "/proxy/" + encodeURIComponent(k);
function Media({ src, ...attrs }: any) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.style.visibility = "visible";
    if (!config) return;
    let object = "",
      closed = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      request(src)
        .then((r) => {
          if (!r.ok) throw Error();
          return r.blob();
        })
        .then((b) => {
          if (!closed) el.src = object = URL.createObjectURL(b);
        })
        .catch(() => (el.style.visibility = "hidden"));
    });
    observer.observe(el);
    return () => {
      closed = true;
      observer.disconnect();
      if (object) URL.revokeObjectURL(object);
    };
  }, [src]);
  return <img alt={attrs.alt ?? ""} {...attrs} ref={ref} src={config ? undefined : src} />;
}
async function download(e: any) {
  if (!config) return;
  e.preventDefault();
  const link = document.createElement("a"),
    path = e.currentTarget.getAttribute("href");
  const response = await request(path);
  if (!response.ok) return;
  link.href = URL.createObjectURL(await response.blob());
  link.download = path.split("/").pop();
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
// Cache proxy bytes only. Each canvas owns and closes its decoded bitmap.
const proxies = new Map<string, Blob>();
let held = 0;
async function load(k: string, signal?: AbortSignal) {
  let data = proxies.get(k);
  if (!data) {
    const r = await request(url(k), { signal });
    if (!r.ok) throw Error("Missing artwork");
    data = await r.blob();
    if (!proxies.has(k) && data.size <= 24 * 1024 * 1024) {
      proxies.set(k, data);
      held += data.size;
      while (held > 64 * 1024 * 1024) {
        const [name, v] = proxies.entries().next().value!;
        held -= v.size;
        proxies.delete(name);
      }
    }
  }
  signal?.throwIfAborted();
  return createImageBitmap(data);
}

function stops(op: any) {
  const out = [{ at: op.start, x: op.x }];
  let at = op.start,
    x = op.x;
  const chars = graphemes(op.text);
  if (op.run) {
    for (const g of op.run.glyphs) {
      at += String.fromCodePoint(...g.codePoints).length;
      x += g.advance;
      out.push({ at, x });
    }
  } else
    for (const [i, c] of chars.entries()) {
      at += c.length;
      for (const [j, k] of Array.from(c).entries())
        x += advance(
          op.font,
          k,
          Array.from(c)[j + 1] || chars[i + 1] || "",
          op.size,
          op.tracking,
        );
      out.push({ at, x });
    }
  return out;
}
function locateText(p: any, o: any, x: number, u: number, v: number) {
  if (o?.start == null) return {};
  const closest = (ops: any[], x: number) =>
    ops.reduce((a, b) => (Math.abs(a.x - x) < Math.abs(b.x - x) ? a : b));
  const list = stops(o),
    first = closest(list, x);
  const endOp = p.ops.find(
    (z: any) => z.owner === o.owner && z.start != null && hit(z, u, v),
  );
  const last = endOp ? closest(stops(endOp), u) : first;
  const src = book.docs[o.owner].parts.find((p: any) => p.id === o.part);
  if (!src) return {};
  const value = displayText(src.body);
  const letter = graphemes(value.slice(0, first.at)).length;
  const cluster = list[list.indexOf(first) + 1];
  const count = cluster
    ? graphemes(value.slice(first.at, cluster.at)).length
    : 1;
  if (!endOp || (first.at === last.at && o.part === endOp.part))
    return { caret: first.at, letter, count };
  if (o.part !== endOp.part)
    return {
      through: endOp.part,
      start: first.at,
      end: last.at,
      quote: value.slice(first.at),
      caret: first.at,
      letter,
      count,
    };
  const start = Math.min(first.at, last.at),
    end = Math.max(first.at, last.at);
  return {
    start,
    end,
    quote: value.slice(start, end),
    caret: first.at,
    letter,
    count,
  };
}
function Leaf({ p, edit, proofMode, loss, select, target, scale = 1.7 }: any) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let on = true;
    const c = document.createElement("canvas");
    const controller = new AbortController();
    paint(c, p, (k: string) => load(k, controller.signal), scale).then(() => {
      if (on && ref.current) {
        const el = ref.current;
        el.width = c.width;
        el.height = c.height;
        el.getContext("2d")!.drawImage(c, 0, 0);
      }
    });
    return () => {
      controller.abort();
      on = false;
    };
  }, [p]);
  const drag = useRef<any>(null);
  const start = useRef([0, 0]);
  function point(e: any) {
    const r = e.currentTarget.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }
  return (
    <div
      className="leaf"
      style={{
        filter: proofMode === "Grayscale" ? "grayscale(1)" : undefined,
        aspectRatio: p.w + "/" + p.h,
      }}
    >
      {proofMode === "Binding" && (
        <div
          style={{
            position: "absolute",
            pointerEvents: "none",
            zIndex: 2,
            top: 0,
            bottom: 0,
            [p.folio % 2 ? "left" : "right"]: 0,
            background: "#311d1677",
            width: (100 * (loss || 12)) / p.w + "%",
          }}
        />
      )}
      <canvas
        ref={ref}
        onPointerDown={(e) => {
          start.current = point(e);
          if (edit) {
            const [u, v] = start.current;
            const panel = p.ops.find(
              (o: any) =>
                o.note &&
                o.type === "box" &&
                o.w > 2 &&
                hit(o, u * p.w, v * p.h) &&
                (!p.focus || o.owner === p.focus),
            );
            if (panel) {
              drag.current = panel;
              e.currentTarget.setPointerCapture(e.pointerId);
            }
          }
        }}
        onPointerCancel={() => (drag.current = null)}
        onPointerMove={(e) => {
          if (!drag.current || !edit) return;
          const [u, v] = point(e),
            [a, b] = start.current,
            box = drag.current;
          if (Math.hypot(u - a, v - b) < 0.01) return;
          edit({
            owner: box.owner,
            note: box.note,
            page: p.owners?.[box.owner] ?? p.index,
            mode: "free",
            x: Math.round(
              Math.max(
                0,
                Math.min(
                  p.w - box.w,
                  box.x + (u - a) * p.w - (p.folio % 2 ? loss : 0),
                ),
              ),
            ),
            y: Math.round(
              Math.max(0, Math.min(p.h - box.h, box.y + (v - b) * p.h)),
            ),
            width: box.w,
            exclude: true,
            leader: true,
          });
        }}
        onPointerUp={async (e) => {
          const [u, v] = point(e).map((n) => Math.min(1, Math.max(0, n))),
            [l, t] = start.current,
            x = l * p.w,
            y = t * p.h;
          if (drag.current) {
            drag.current = null;
            if (Math.hypot(u - l, v - t) > 0.01) return;
          }
          const a = [...p.ops]
            .reverse()
            .find(
              (a) =>
                (a.part || a.asset || a.note || a.layer || a.destination) &&
                hit(a, x, y),
            );
          if (p.focus && a?.owner && a.owner !== p.focus) return;
          let originalRegion;
          if (a?.asset) {
            try {
              const img = await load(a.asset);
              originalRegion = sourceRect(a, img, [x, y], [u * p.w, v * p.h]);
              (img as any).close?.();
            } catch {
              // ignore unreadable preview artwork
            }
          }
          select({
            originalRegion,
            destination: a?.destination,
            owner: a?.owner || p.id,
            page: p.owners?.[a?.owner || p.id] ?? p.index,
            part: a?.destinationPart || a?.part,
            note: a?.destinationPart ? undefined : a?.note,
            page_id: a?.page_id,
            part_id: a?.part_id,
            placement_id: a?.placement_id,
            slot: a?.slot,
            asset: a?.asset,
            quote: a?.text,
            start: a?.start,
            end: a?.end,
            ...locateText(p, a, x, u * p.w, v * p.h),
            intersects: [
              ...new Set(
                p.ops
                  .filter(
                    (o: any) =>
                      o.x <= Math.max(l, u) * p.w &&
                      o.x + o.w >= Math.min(l, u) * p.w &&
                      o.y - (o.size || 0) <= Math.max(t, v) * p.h &&
                      o.y + (o.h || 0) >= Math.min(t, v) * p.h,
                  )
                  .map((o: any) => o.note || o.part || o.slot)
                  .filter(Boolean),
              ),
            ],
            region: [
              Math.min(l, u) * 100,
              Math.min(t, v) * 100,
              Math.abs(u - l) * 100,
              Math.abs(v - t) * 100,
            ],
          });
        }}
      />
      {target?.caret != null &&
        proofMode !== "Reading" &&
        p.ops
          .filter(
            (o: any) =>
              o.owner === target.owner &&
              o.part === target.part &&
              o.start <= target.caret &&
              o.end >= target.caret,
          )
          .map((o: any, i: number) => {
            const caret = stops(o).find((s) => s.at >= target.caret);
            return caret ? (
              <i
                key={i}
                style={{
                  pointerEvents: "none",
                  position: "absolute",
                  left: (100 * caret.x) / p.w + "%",
                  top: (100 * (o.y - o.size)) / p.h + "%",
                  height: (120 * o.size) / p.h + "%",
                  borderLeft: "2px solid #bf5422",
                }}
              />
            ) : null;
          })}
      {target &&
        proofMode !== "Reading" &&
        p.ops
          .filter(
            (o: any) =>
              o.owner === target.owner &&
              ((target.note &&
                o.note === target.note &&
                o.type === "box" &&
                o.w > 2) ||
                (target.part && o.part === target.part && o.type === "text")),
          )
          .map((o: any, i: number) => (
            <span
              key={i}
              style={{
                position: "absolute",
                pointerEvents: "none",
                background: "#eba42726",
                outline: "1px solid #bf742c99",
                left: (100 * o.x) / p.w + "%",
                top: (100 * (o.y - (o.size || 0))) / p.h + "%",
                width: (100 * o.w) / p.w + "%",
                height: (100 * (o.h || o.size * 1.2)) / p.h + "%",
              }}
            />
          ))}
      {proofMode !== "Reading" &&
        target?.page === (p.owners?.[target?.owner] ?? p.index) &&
        target.region && (
          <span
            className="pin"
            style={{
              left: target.region[0] + "%",
              top: target.region[1] + "%",
              width: target.region[2] + "%",
              height: target.region[3] + "%",
            }}
          />
        )}
    </div>
  );
}
function App() {
  const { collapsed, selected, toggle, clear } = useWorkspace();
  const [sample, sampleTo] = use("");
  const [specimen, specimenTo] = use<any>(null);

  const [branch, branchTo] = use(""),
    [delta, deltaTo] = use<any>(null);
  const [currentProof, showCurrent] = use(""),
    [compare, compareTo] = use(""),
    [selectSlot, slotTo] = use("lead"),
    [letter, letterTo] = use(0),
    [offset, offsetTo] = use(0),
    [physical, bind] = use<any[]>([]),
    [tiles, tile] = use<any[]>([]),
    [total, count] = use(0),
    [toc, contents] = use<any[]>([]),
    [component, partTo] = use("Interior"),
    [jobs, jobList] = use<any[]>([]),
    [context, C] = use(false);
  const [s, set] = use(initial),
    [id, go] = use(initial.orders[0][0]),
    [view, show] = use("Proof"),
    [tab, inspect] = use("Review"),
    [left, L] = use(innerWidth > 900),
    [right, R] = use(innerWidth > 720),
    [q, search] = use(""),
    [pg, page] = use(0),
    [files, filesTo] = use<any[]>([]),
    [dragging, dragTo] = use<any>(null),
    [inventory, inventoryTo] = use<any>({}),
    [proofMode, modeTo] = use("Clean"),
    [zoom, Z] = use(100),
    [single, S] = use(false),
    [pages, paginate] = use<any[]>([]),
    [target, pick] = use<any>(null),
    [text, write] = use(""),
    [msg, tell] = use(""),
    [busy, wait] = use(false),
    [report, reportTo] = use<any>(null),
    [filter, F] = use("All"),
    [outputScope, setOutputScope] = use("Document"),
    [address, addressTo] = use("Selection"),
    [round, setRound] = use(""),
    [scope, scopeTo] = use("Document"),
    [alt, choose] = use(""),
    [expanded, expand] = use(""),
    [reply, replyTo] = use(""),
    [status, setStatus] = use("open"),
    [vol, V] = use(0);
  const d = book.docs[id],
    bound = React.useMemo(() => bindDocument(d, s), [d, s]),
    order = s.orders[vol],
    t = style(d, s),
    asset =
      alt ||
      (selectSlot === "lead"
        ? t.image || d.slots[0]?.asset || d.art[0]
        : t.images?.[selectSlot] ||
          d.slots.find((a: any) => a.id === selectSlot)?.asset),
    grade = {
      ...t.treatment,
      ...t.frames?.[selectSlot],
      ...(t.slotFrames?.[selectSlot]?.[asset] || t.frame?.[asset]),
    },
    idx = order.indexOf(id);
  const list = order
    .map((k: string) => book.docs[k])
    .filter((x: any) =>
      [x.title, x.kind, x.group]
        .join(" ")
        .toLowerCase()
        .includes(q.toLowerCase()),
    );
  const candidates = Array.from(
    new Set<string>([
      ...(d.slots.find(
        (o: any, i: number) =>
          o.id === selectSlot || (i === 0 && selectSlot === "lead"),
      )?.candidates || d.art),
      ...(t.candidates || []),
    ]),
  );
  const commitArt = async (k: string) => {
    if (!k) return;
    const result = await patch(
      selectSlot === "lead" ? { image: k } : { images: { [selectSlot]: k } },
    );
    if (result) choose("");
  };
  const open = (k: string) => {
    if (!book.docs[k]) {
      tell("Document removed from this source");
      return;
    }
    go(k);
    const dest = s.orders.findIndex((order: string[]) => order.includes(k));
    if (vol !== dest) offsetTo(0);
    slotTo("lead");
    compareTo("");
    C(false);
    V(dest);
    page(0);
    dragTo(null);
    show("Proof");
    pick(null);
    choose("");
    write("");
    reportTo(null);
    expand("");
    if (innerWidth < 900) L(false);
  };
  useEffect(() => {
    if (
      !context &&
      target &&
      pages[0]?.id === id &&
      (target.part || target.note || target.slot)
    ) {
      const matches = pages.filter((p) =>
        p.ops.some(
          (o: any) =>
            (!o.owner || o.owner === id) &&
            (((target.part || target.note) &&
              o.part === (target.part || target.note) &&
              (!target.quote ||
                !target.part ||
                o.text === target.quote ||
                (o.start <= target.start && o.end > target.start))) ||
              (target.slot && target.slot === o.slot)),
        ),
      );
      const match = matches.find((p) => p.index === target.page) || matches[0];
      if (match && match.index !== target.page) {
        pick({ ...target, page: match.index, region: null });
        page(match.index);
      }
    }
  }, [pages, target, id, context]);
  const drawer = (v: string) => {
    R(true);
    inspect(v);
    if (innerWidth < 720) L(false);
  };
  useEffect(() => {
    const k = Math.random();
    worker.onmessage = (e) => {
      if (e.data.key === k) {
        if (e.data.error) tell(e.data.error);
        else {
          paginate(e.data.pages);
          bind(e.data.physical);
          tile(e.data.tiles);
          count(e.data.total);
          contents(e.data.toc);
          inventoryTo(e.data.inventory || {});
          page((old) =>
            Math.max(
              0,
              Math.min(old, (context ? e.data.total : e.data.pages.length) - 1),
            ),
          );
        }
      }
    };
    worker.postMessage({
      key: k,
      book: sentBook === book ? undefined : book,
      id,
      vol,
      context,
      tiles: view === "Pages",
      offset,
      s:
        dragging && dragging.owner === id
          ? {
              ...s,
              design: {
                ...s.design,
                [id]: {
                  ...s.design[id],
                  notes: {
                    ...t.notes,
                    [dragging.note]: {
                      ...t.notes?.[dragging.note],
                      ...dragging,
                    },
                  },
                },
              },
            }
          : alt
            ? {
                ...s,
                design: {
                  ...s.design,
                  [id]: {
                    ...s.design[id],
                    ...(selectSlot === "lead"
                      ? { image: alt }
                      : { images: { ...t.images, [selectSlot]: alt } }),
                  },
                },
              }
            : s,
    });
    sentBook = book;
  }, [dragging, id, s, alt, selectSlot, context, view, offset]);
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const v = await api("studio");
        if (v.revision > s.revision) {
          if (v.source !== book.sha) {
            location.reload();
            return;
          }
          const fresh = await api(
            "state",
            branch ? { alternative: branch } : {},
          );
          if (JSON.stringify(fresh.fonts) !== JSON.stringify(s.fonts)) {
            location.reload();
            return;
          }
          V(fresh.orders.findIndex((list: string[]) => list.includes(id)));
          set(fresh);
        }
      } catch {
        // retry on next poll interval
      }
    }, 5500);
    return () => clearInterval(timer);
  }, [s, id, branch]);
  useEffect(() => {
    if (msg) {
      const timer = setTimeout(() => tell(""), 6000);
      return () => clearTimeout(timer);
    }
  }, [msg]);
  useEffect(() => {
    document.getElementById("selected")?.scrollIntoView({ block: "nearest" });
  }, [id, left]);
  useEffect(() => {
    if (view !== "Production") return;
    const reload = () =>
      api("read_jobs")
        .then(jobList)
        .catch((e) => tell(e.message));
    reload();
    const timer = setInterval(reload, 4000);
    return () => clearInterval(timer);
  }, [view]);
  async function switchLayout(key: string) {
    try {
      const state = await api("state", key ? { alternative: key } : {});
      set(state);
      V(state.orders.findIndex((l: string[]) => l.includes(id)));
      branchTo(key);
      deltaTo(null);
      page(0);
      C(false);
      pick(null);
      choose("");
      show("Proof");
    } catch (e: any) {
      tell(e.message);
    }
  }
  async function act(op: string, args: any = {}, saved = "Saved") {
    wait(true);
    try {
      if (branch) {
        if (op === "apply_change_set") op = "edit_alternative";
        if (
          [
            "edit_alternative",
            "accept_alternative",
            "rebase_alternative",
            "discard_alternative",
            "layout_impact",
            "preflight",
          ].includes(op)
        )
          args.alternative = branch;
        if (
          [
            "restore_document",
            "undo_layout",
            "redo_layout",
            "queue_export",
            "sync_manuscript",
            "refresh_package",
            "stage_copyfit",
            "preview_copyfit",
          ].includes(op)
        )
          throw Error("Return to the active design first.");
      }
      const r = await api(op, { expected: s.revision, ...args });
      if (op === "layout_impact") {
        deltaTo(r);
        return r;
      }
      if (op === "create_alternative") {
        await switchLayout(r.alternative);
        drawer("History");
        return r;
      }
      if (["accept_alternative", "discard_alternative"].includes(op)) {
        await switchLayout("");
        tell(saved);
        return r;
      }
      deltaTo(null);
      if (op === "queue_export") {
        jobList(await api("read_jobs"));
        tell("Queued revision " + s.revision);
        return r;
      }
      if (op === "sync_manuscript" || op === "refresh_package") {
        location.reload();
        return r;
      }
      if (["preflight", "export_edition", "render_spread"].includes(op)) {
        reportTo(r);
        return r;
      }
      const next = await api("state", branch ? { alternative: branch } : {});
      V(next.orders.findIndex((list: string[]) => list.includes(id)));
      set(next);
      tell(saved);
      return r;
    } catch (e: any) {
      tell(e.message);
      try {
        set(await api("state", branch ? { alternative: branch } : {}));
      } catch {
        await switchLayout("");
      }
    } finally {
      wait(false);
    }
  }
  const verifyLeaf = async () => {
    if (!active || alt || dragging)
      return tell("Commit or cancel the preview first");
    try {
      const r = await api("read_layout", {
        id,
        page: active.owners?.[id] ?? active.index,
        alternative: branch || undefined,
      });
      const canonical = (ops: any[]) =>
        JSON.stringify(ops, (_, x) =>
          typeof x === "number"
            ? Math.round(x * 1000) / 1000
            : x && typeof x === "object" && !Array.isArray(x)
              ? Object.fromEntries(
                  Object.entries(x).sort(([a], [b]) => a.localeCompare(b)),
                )
              : x,
        );
      const diff = active.ops.findIndex(
        (o: any, i: number) => canonical([o]) !== canonical([r.page.ops[i]]),
      );
      tell(
        active.folio === r.page.folio &&
          diff === -1 &&
          active.ops.length === r.page.ops.length
          ? "Canvas and headless page match at 0.001 pt"
          : "Layout differs at operation " +
              (diff === -1 ? active.ops.length : diff),
      );
    } catch (e) {
      tell(String(e));
    }
  };
  const patch = (p: any, label = "Adjust " + d.title) =>
    act("apply_change_set", { label, id, changes: [{ id, patch: p }] });
  const settings = (p: any) =>
    act("apply_change_set", { settings: p, label: "Update edition settings" });
  const move = (key: string, before: any) =>
    act("apply_change_set", {
      changes: [{ id: key, before }],
      label: "Move " + book.docs[key].title,
    });

  const [assign, assignTo] = use("");
  const reading = context ? physical : pages.filter((p) => p.id === id);
  const first =
    !single &&
    pg > 0 &&
    reading[pg]?.folio % 2 === 1 &&
    reading[pg - 1]?.folio === reading[pg].folio - 1
      ? pg - 1
      : pg;
  const next =
    first +
    (!single &&
    reading[first]?.folio % 2 === 0 &&
    reading[first + 1]?.folio === reading[first].folio + 1
      ? 2
      : 1);
  const para = t.parts?.[target?.part] || {};
  const changePara = (data: any) => patch({ parts: { [target.part]: data } });
  const active = reading[pg];
  function visit(n: number) {
    page(n);
    const k = reading[n]?.id;
    if (context && k && k !== id) {
      go(k);
      pick(null);
      slotTo("lead");
      choose("");
      write("");
    }
  }
  const threads = s.threads.filter(
    (x: any) =>
      (filter === "All" || x.status === filter) &&
      (scope === "All works" || !x.id || x.id === id),
  );
  const sourcePart = d.parts.find((p: any) => p.id === target?.part);
  const fields = (obj: any, save: any, defs: any[]) =>
    defs.map(([k, name, min, max, step = 1, base]) => (
      <label key={id + k + obj[k]}>
        {name}
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          defaultValue={obj[k] ?? base}
          onBlur={(e) => {
            const a = e.target.valueAsNumber;
            if (
              e.target.validity.valid &&
              isFinite(a) &&
              a !== (obj[k] ?? base)
            )
              save({ [k]: a });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
      </label>
    ));
  const select = (
    title: string,
    val: string,
    options: string[],
    change: any,
  ) => (
    <label>
      {title}
      <select value={val} onChange={(e) => change(e.target.value)}>
        {options.map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
    </label>
  );
  const focus = (a: any) => {
    pick(a);
    if (a.slot && a.slot !== "background") slotTo(a.slot);
    if (a.asset && tab === "Adjust") drawer("Art");
    else drawer(tab === "Adjust" ? "Adjust" : "Review");
  };
  const cover = s.settings.covers?.[vol] || {};
  const coverPatch = (values: any) => settings({ covers: { [vol]: values } });
  let jacketPage = null;
  if (view === "Production" && component !== "Interior" && cover.spine)
    try {
      jacketPage = jacket(book, s, vol, component === "Mask");
    } catch {
      // incomplete cover dimensions
    }
  if (view === "Production" && component === "Endpaper")
    jacketPage = cover.endAsset ? endpaper(s, vol) : null;
  const output =
    component === "Interior"
      ? outputScope === "Document"
        ? { id }
        : { volume: vol }
      : { volume: vol, component: component.toLowerCase() };
  const targetName = (a: any) =>
    a?.quote || a?.slot || a?.note || "Page " + (1 + (a?.page ?? pg));
  const threadList = threads.map((x: any) => (
    <section className="thread" key={x.finding}>
      <button
        className="jump"
        onClick={() => {
          open(x.id || id);
          page(x.target?.page || 0);
          pick(x.currentTarget || x.target);
          expand(x.finding);
        }}
      >
        <Pin />
        {book.docs[x.id]?.title || "Edition"}
        <ArrowUpRight />
      </button>
      <small>{targetName(x.target)}</small>
      {x.unresolved && <p role="alert">{x.unresolved}</p>}
      {x.target?.originalRegion && (
        <small>
          Original image ·{" "}
          {x.target.originalRegion
            .map((n: number) => n.toFixed(1) + "%")
            .join(" / ")}
        </small>
      )}
      {x.id && (
        <button
          onClick={async () => {
            const r = x.originalProof
              ? { url: x.originalProof }
              : await act("render_spread", {
                  id: x.id,
                  page: x.target?.page || 0,
                  revision: x.at,
                });
            if (r) {
              const current =
                book.docs[x.id] &&
                (await act("render_spread", {
                  id: x.id,
                  target: x.currentTarget || x.target,
                  page: x.id === id ? active?.owners?.[id] || 0 : 0,
                }));
              showCurrent(current?.url || "");
              compareTo(r.url);
            }
          }}
        >
          Compare original · r{x.at}
        </button>
      )}
      {x.target?.asset && (
        <details>
          <summary>Artwork at comment time</summary>
          <Media className="big" src={url(x.target.asset)} />
          <small>{x.target.asset}</small>
        </details>
      )}
      {x.replies.map((r: any) => (
        <div key={r.id}>
          <b>{r.author}</b> <em>{r.status}</em>
          <p>{r.body}</p>
          {r.proof?.startsWith("/proofs/") && (
            <a onClick={download} href={r.proof} target="_blank">
              View proof
            </a>
          )}
        </div>
      ))}
      {expanded === x.finding ? (
        <>
          <textarea
            placeholder="Reply to thread"
            value={reply}
            onChange={(e) => replyTo(e.target.value)}
          />
          {select(
            "Status",
            status,
            ["open", "ready", "resolved", "rejected"],
            setStatus,
          )}
          <button
            className="primary"
            disabled={!reply.trim()}
            onClick={async () => {
              if (
                await act("reply_to_finding", {
                  finding: x.finding,
                  last: x.last,
                  body: reply,
                  status,
                  author: "Reviewer",
                })
              ) {
                replyTo("");
                expand("");
              }
            }}
          >
            Send reply
          </button>
        </>
      ) : (
        <button
          onClick={() => {
            expand(x.finding);
            replyTo("");
            setStatus("open");
          }}
        >
          Reply
        </button>
      )}
    </section>
  ));
  const panel = (
    <aside className="right">
      <div className="tabs">
        {["Review", "Adjust", "Art", "History"].map((v, i) => (
          <button
            key={v}
            className={tab === v ? "active" : ""}
            onClick={() => inspect(v)}
          >
            {
              [
                <MessageSquare key="Review" />,
                <SlidersHorizontal key="Adjust" />,
                <Images key="Art" />,
                <History key="History" />,
              ][i]
            }
            {v}
          </button>
        ))}
      </div>
      <div className="scroll pad">
        {tab === "Review" ? (
          <>
            <div className="row">
              <h3>Comments</h3>
              <button
                onClick={() => {
                  const all = s.threads.filter((x: any) =>
                      ["open", "ready"].includes(x.status),
                    ),
                    n =
                      all[
                        (all.findIndex((x: any) => x.finding === expanded) +
                          1) %
                          all.length
                      ];
                  if (n) {
                    open(n.id || id);
                    page(n.target?.page || 0);
                    pick(n.currentTarget || n.target);
                    expand(n.finding);
                    scopeTo("All works");
                    F("All");
                  }
                }}
              >
                Next change
              </button>
              <em>{threads.length}</em>
            </div>
            <div className="composer">
              {select(
                "Attach to",
                address,
                ["Selection", "Document", "Section", "Volume", "Edition"],
                addressTo,
              )}
              <label>
                Round
                <input
                  value={round}
                  onChange={(e) => setRound(e.target.value)}
                />
              </label>
              <div className="target">
                <Pin />
                {target
                  ? targetName(target)
                  : "Page " + (pg + 1) + " · " + d.title}
                {target && <button onClick={() => pick(null)}>×</button>}
              </div>
              <textarea
                value={text}
                onChange={(e) => write(e.target.value)}
                placeholder="Leave a direction for the agent…"
              />
              <div className="row">
                <small>To editing agent</small>
                <button
                  className="primary"
                  disabled={!text.trim() || busy}
                  onClick={async () => {
                    if (
                      await act(
                        "comment_on_layout",
                        {
                          id: ["Edition", "Volume"].includes(address)
                            ? undefined
                            : id,
                          round,
                          target: {
                            scope: address,
                            volume: address === "Edition" ? undefined : vol,
                            group:
                              address === "Section"
                                ? d.group_id || d.group
                                : undefined,
                            ...(address === "Selection"
                              ? target || { page: active?.index || 0 }
                              : {}),
                            folio: active?.folio,
                            source: book.sha,
                            alternative: branch || undefined,
                          },
                          body: text,
                          author: "Reviewer",
                        },
                        "Comment saved for agent",
                      )
                    ) {
                      pick(null);
                      write("");
                      F("All");
                    }
                  }}
                >
                  <Send />
                  Post
                </button>
              </div>
            </div>
            <div className="row filters">
              {select("", scope, ["Document", "All works"], scopeTo)}
              {select(
                "",
                filter,
                ["All", "open", "ready", "resolved", "rejected"],
                F,
              )}
            </div>
            {threadList.length ? (
              threadList
            ) : (
              <div className="empty">
                <MessageSquare size={25} />
                <b>No comments here</b>
                <p>
                  Select text or drag a region on the proof to direct the next
                  edit.
                </p>
              </div>
            )}
            <hr />
            <div className="row">
              <h4>Historian notes</h4>
              <em>{d.notes.length}</em>
            </div>
            <small>Printed in this work</small>
            {bound.notes.map((n: any) => (
              <details key={n.id}>
                <summary>
                  {n.unresolved ? "Review anchor · " : ""}
                  {n.anchor}
                </summary>
                <p>{n.text}</p>
                <button
                  onClick={() => {
                    const body = prompt("Proposed note wording", n.text);
                    if (body && body !== n.text)
                      act("propose_source", {
                        id,
                        action: "note",
                        target: { note: n.id },
                        body,
                      });
                  }}
                >
                  Propose wording
                </button>
                <button
                  onClick={() => {
                    const p = reading.findIndex((p) =>
                      p.ops.some((o: any) => o.owner === id && o.note === n.id),
                    );
                    if (p >= 0) {
                      page(p);
                      pick({
                        owner: id,
                        note: n.id,
                        page: reading[p].owners?.[id],
                      });
                    }
                  }}
                >
                  Show note
                </button>
                <button
                  onClick={() => {
                    const p = reading.findIndex((p) =>
                      p.ops.some(
                        (o: any) => o.owner === id && o.part === n.part_id,
                      ),
                    );
                    if (p >= 0) {
                      page(p);
                      pick({
                        owner: id,
                        part: n.part_id,
                        page: reading[p].owners?.[id],
                      });
                    }
                  }}
                >
                  Show passage
                </button>
                {n.unresolved &&
                  suggestions(d, n).map((r: any) => (
                    <button
                      key={r.part}
                      onClick={() =>
                        patch({ notes: { [n.id]: { anchorPart: r.part } } })
                      }
                    >
                      Use ¶{r.index + 1} · {r.excerpt.slice(0, 70)}
                    </button>
                  ))}
                <label>
                  Print anchor
                  <select
                    value={t.notes?.[n.id]?.anchorPart || ""}
                    onChange={(e) =>
                      patch({
                        notes: {
                          [n.id]: { anchorPart: e.target.value || null },
                        },
                      })
                    }
                  >
                    <option value="">Follow source</option>
                    {d.parts.map((p: any, i: number) => (
                      <option key={p.id} value={p.id}>
                        {i + 1} · {p.body.slice(0, 50)}
                      </option>
                    ))}
                  </select>
                </label>
                {select(
                  "Position",
                  t.notes?.[n.id]?.mode || t.noteMode,
                  [
                    "inline",
                    "margin",
                    "facing",
                    "end",
                    "foot",
                    "overlay",
                    "free",
                    "hidden",
                  ],
                  (mode: string) => patch({ notes: { [n.id]: { mode } } }),
                )}
                <label>
                  Fallback order
                  <input
                    placeholder="margin, facing, inline"
                    defaultValue={t.notes?.[n.id]?.fallbacks?.join(", ")}
                    onBlur={(e) => {
                      const fallbacks = e.target.value
                        .split(",")
                        .map((k) => k.trim())
                        .filter(Boolean);
                      if (
                        fallbacks.join() !==
                        (t.notes?.[n.id]?.fallbacks || []).join()
                      )
                        patch({ notes: { [n.id]: { fallbacks } } });
                    }}
                  />
                </label>
                <label>
                  Pin position
                  <input
                    type="checkbox"
                    checked={!!t.notes?.[n.id]?.pinned}
                    onChange={(e) =>
                      patch({ notes: { [n.id]: { pinned: e.target.checked } } })
                    }
                  />
                </label>
                <button
                  onClick={() =>
                    patch({
                      notes: { [n.id]: { split: !t.notes?.[n.id]?.split } },
                    })
                  }
                >
                  {t.notes?.[n.id]?.split
                    ? "Keep whole"
                    : "Permit continuation"}
                </button>
                <button
                  onClick={() =>
                    patch({
                      notes: { [n.id]: { leader: !t.notes?.[n.id]?.leader } },
                    })
                  }
                >
                  {t.notes?.[n.id]?.leader ? "Hide" : "Draw"} leader
                </button>
                {fields(
                  t.notes?.[n.id] || {},
                  (v: any) => patch({ notes: { [n.id]: v } }),
                  [["opacity", "Panel opacity", 0, 1, 0.05, 1]],
                )}
                {(t.notes?.[n.id]?.mode || t.noteMode) === "free" && (
                  <label>
                    Wrap following text
                    <input
                      type="checkbox"
                      checked={!!t.notes?.[n.id]?.exclude}
                      onChange={() =>
                        patch({
                          notes: {
                            [n.id]: { exclude: !t.notes?.[n.id]?.exclude },
                          },
                        })
                      }
                    />
                  </label>
                )}
                {fields(
                  t.notes?.[n.id] || {},
                  (p: any) => patch({ notes: { [n.id]: p } }),
                  [
                    ["size", "Type · pt", 6, 24, 0.5, 9.3],
                    ...((t.notes?.[n.id]?.mode || t.noteMode) === "free"
                      ? [
                          ["x", "Left", 0, t.w, 1, t.margin],
                          ["y", "Top", 0, t.h, 1, t.margin],
                          ["width", "Width", 60, t.w, 1, 180],
                        ]
                      : []),
                  ],
                )}
                <button
                  onClick={() => {
                    C(false);
                    const i = pages.findIndex((p) =>
                      p.ops.some((o: any) => o.part === n.id),
                    );
                    page(Math.max(0, i));
                    pick({ note: n.id, quote: n.anchor, page: Math.max(0, i) });
                  }}
                >
                  Comment on note
                </button>
              </details>
            ))}
          </>
        ) : tab === "Adjust" ? (
          <>
            <div className="row">
              <h3>Document</h3>
              <button onClick={() => patch({ locked: !t.locked })}>
                {t.locked ? <Lock /> : <Unlock />}
                {t.locked ? "Unlock" : "Lock"}
              </button>
            </div>
            <details>
              <summary>Specimen and permissions</summary>
              <input
                value={sample}
                placeholder="Test a string"
                onChange={(e) => sampleTo(e.target.value)}
              />
              <button
                onClick={async () => {
                  try {
                    specimenTo(
                      await api("inspect_typography", {
                        id,
                        body: sample || d.title,
                      }),
                    );
                  } catch (e) {
                    tell(String(e));
                  }
                }}
              >
                Shape sample
              </button>
              {specimen && (
                <p>
                  {specimen.run.glyphs.length} glyphs ·{" "}
                  {specimen.missing.length} missing
                </p>
              )}
              {[...(book.fonts || []), ...(s.fonts || [])].map((n) => (
                <section key={n}>
                  <b>{n}</b>
                  {["preview", "production", "redistribute"].map((k) => (
                    <label key={k}>
                      {k}
                      <input
                        type="checkbox"
                        checked={
                          s.settings.fontRights?.[n]?.[k] ??
                          k !== "redistribute"
                        }
                        onChange={(e) =>
                          settings({
                            fontRights: { [n]: { [k]: e.target.checked } },
                          })
                        }
                      />
                    </label>
                  ))}
                </section>
              ))}
            </details>
            <label>
              Typeface
              <select
                value={t.font}
                onChange={(e) =>
                  patch({ font: +e.target.value, axes: null, features: null })
                }
              >
                {[
                  "Lora",
                  "Lora Bold",
                  "Lora Italic",
                  "DejaVu Serif",
                  "DejaVu Sans",
                  ...(book.fonts || []),
                  ...(s.fonts || []),
                ].map((n, i) => (
                  <option key={n} value={i}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="upload">
              Add licensed font
              <input
                hidden
                type="file"
                accept=".ttf,.otf"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    parse(await file.arrayBuffer());
                    const name = file.name.replace(/[^a-zA-Z0-9_ .-]/g, "_");
                    const r = await upload(
                      "/media/" +
                        publication +
                        "/font/" +
                        encodeURIComponent(name),
                      {
                        method: "PUT",
                        body: file,
                        headers: {
                          "content-type": name.toLowerCase().endsWith("ttf")
                            ? "font/ttf"
                            : "font/otf",
                        },
                      },
                    );
                    if (!r.ok) throw Error("Use a unique font name");
                    await api("register_font", {
                      expected: s.revision,
                      asset: name,
                    });
                    location.reload();
                  } catch (e: any) {
                    tell(e.message);
                  }
                }}
              />
            </label>
            <details>
              <summary>OpenType & variable axes</summary>
              {(() => {
                const f = describe(+t.font);
                return (
                  <>
                    <p>{f.name}</p>
                    {f.restricted && <p>Restricted embedding</p>}
                    {f.features
                      .filter(
                        (tag) =>
                          [
                            "liga",
                            "dlig",
                            "smcp",
                            "c2sc",
                            "tnum",
                            "pnum",
                            "onum",
                            "lnum",
                            "frac",
                            "swsh",
                            "calt",
                            "kern",
                            "zero",
                            "sups",
                            "subs",
                            "ordn",
                            "salt",
                          ].includes(tag) || tag.startsWith("ss"),
                      )
                      .map((tag) => (
                        <label key={tag}>
                          {(
                            {
                              liga: "Ligatures",
                              dlig: "Discretionary ligatures",
                              smcp: "Small caps",
                              tnum: "Tabular figures",
                              pnum: "Proportional figures",
                              onum: "Old-style figures",
                              lnum: "Lining figures",
                              frac: "Fractions",
                              kern: "Kerning",
                              calt: "Contextual alternates",
                              sups: "Superscript",
                              subs: "Subscript",
                              ordn: "Ordinals",
                            } as any
                          )[tag] || tag}
                          <input
                            type="checkbox"
                            checked={
                              t.features?.[tag] ??
                              (tag === "kern" ||
                                tag === "calt" ||
                                (tag === "liga" && !!(t.features || t.axes)))
                            }
                            onChange={(e) =>
                              patch({ features: { [tag]: e.target.checked } })
                            }
                          />
                        </label>
                      ))}
                    {fields(
                      t.axes || {},
                      (data: any) => patch({ axes: data }),
                      Object.entries(f.axes).map(([tag, r]: any) => [
                        tag,
                        r.name || tag,
                        r.min,
                        r.max,
                        0.1,
                        r.default,
                      ]),
                    )}
                    <button
                      onClick={() => patch({ features: null, axes: null })}
                    >
                      Reset advanced type
                    </button>
                  </>
                );
              })()}
            </details>
            {select(
              "Template",
              t.template || "Automatic",
              ["Automatic", ...Object.keys(s.templates)],
              (v: string) => patch({ template: v === "Automatic" ? null : v }),
            )}
            <button
              onClick={() => {
                const name = prompt("Template name");
                if (!name) return;
                const keys = [
                  "font",
                  "margin",
                  "titleSize",
                  "leading",
                  "size",
                  "ink",
                  "accent",
                  "paper",
                  "height",
                  "wrap",
                  "noteMode",
                  "align",
                  "grid",
                  "form",
                  "background",
                  "indent",
                  "gap",
                  "start",
                  "columns",
                  "channel",
                  "keepTogether",
                  "extent",
                  "features",
                  "axes",
                  "treatment",
                  "frames",
                  "suppressOpener",
                  "repeatHeading",
                ];
                act("apply_change_set", {
                  label: "Save template",
                  templates: {
                    [name]: {
                      ...Object.fromEntries(keys.map((k) => [k, t[k]])),
                      layers: promote(t.layers || [], d),
                    },
                  },
                });
              }}
            >
              Save as template
            </button>
            {Object.keys(s.templates).length > 0 && (
              <button
                onClick={async () => {
                  try {
                    const r = await api("rank_templates", {
                      id,
                      assets: Object.keys(s.templates),
                    });
                    const best = r.rankings[0];
                    if (
                      confirm(
                        r.rankings
                          .map(
                            (v: any) =>
                              v.name +
                              " · " +
                              v.folios.length +
                              " pages · " +
                              v.issues.length +
                              " flags",
                          )
                          .join("\n") +
                          "\nTry " +
                          best.name +
                          " in an alternative?",
                      )
                    )
                      act("create_alternative", {
                        label: best.name,
                        changes: [{ id, patch: { template: best.name } }],
                      });
                  } catch (e) {
                    tell(String(e));
                  }
                }}
              >
                Compare templates
              </button>
            )}
            {select(
              "Review state",
              t.review || "Draft",
              ["Draft", "Designed", "Reviewed", "Approved"],
              (review: string) => patch({ review }),
            )}
            {fields(t, patch, [
              ["size", "Type · pt", 7, 26, 0.1],
              ["leading", "Leading", 1, 2.5, 0.05],
              ["titleSize", "Title · pt", 12, 50, 1, 25],
              ["margin", "Margin · pt", 15, 105],
              ["height", "Image · pt", 60, 350],
            ])}
            {select(
              "Art flow",
              t.wrap,
              [
                "block",
                "left",
                "right",
                "plate",
                "inner",
                "outer",
                "margin",
                "crossover",
                "background",
                "inset",
                "bleed",
                "none",
              ],
              (wrap: string) => patch({ wrap }),
            )}
            {select(
              "Start on",
              t.start,
              ["any", "continuous", "recto", "verso"],
              (start: string) => patch({ start }),
            )}
            {t.start === "continuous" && (
              <>
                {fields(t, patch, [
                  ["separation", "Space before · pt", 0, 140],
                ])}
                <label>
                  Keep on one leaf when possible
                  <input
                    type="checkbox"
                    checked={!!t.keepTogether}
                    onChange={() => patch({ keepTogether: !t.keepTogether })}
                  />
                </label>
              </>
            )}
            <label>
              Print paper tint
              <input
                type="checkbox"
                checked={!!t.printPaper}
                onChange={() => patch({ printPaper: !t.printPaper })}
              />
            </label>
            {select(
              "Form",
              t.form || d.form || "prose",
              ["prose", "verse", "notice"],
              (form: string) => patch({ form }),
            )}
            {select(
              "Alignment",
              t.align,
              ["left", "justify", "center", "right"],
              (align: string) => patch({ align }),
            )}
            <details>
              <summary>Rhythm & fit</summary>
              {fields(t, patch, [
                ["gap", "Paragraph gap · em", 0, 3, 0.05],
                ["columns", "Columns", 1, 6, 1, 1],
                ["channel", "Column gap", 0, 90, 1, 14],
                ["indent", "Indent · pt", 0, 80],
                ["floatWidth", "Wrap fraction", 0.2, 0.7, 0.05],
                ["grid", "Grid · pt", 0, 50],
                ["extent", "Page budget", 0, 500, 1, 0],
              ])}
            </details>
            {select(
              "Notes",
              t.noteMode,
              ["inline", "margin", "facing", "foot", "end", "overlay"],
              (noteMode: string) => patch({ noteMode }),
            )}
            {["paper", "ink", "accent"].map((k) => (
              <label key={k}>
                {k}
                <input
                  type="color"
                  key={id + t[k]}
                  defaultValue={t[k]}
                  onBlur={(e) => patch({ [k]: e.target.value })}
                />
              </label>
            ))}
            <Inheritance key={id} book={book} s={s} id={id} act={act} />
            <hr />
            <details>
              <summary>Page layers</summary>
              <button onClick={verifyLeaf}>Check headless parity</button>
              <button
                onClick={() => patch({ suppressOpener: !t.suppressOpener })}
              >
                {t.suppressOpener ? "Restore" : "Suppress"} opener header
              </button>
              <button
                onClick={() =>
                  patch({
                    geometryLock: t.geometryLock
                      ? null
                      : { first: pages[0]?.folio, pages: pages.length },
                  })
                }
              >
                {t.geometryLock ? "Release" : "Pin"} physical pages
              </button>
              <button
                onClick={() =>
                  patch({
                    layers: [
                      ...(t.layers || []),
                      {
                        id: crypto.randomUUID(),
                        page: active?.index || 0,
                        x: 50,
                        y: 80,
                        w: 180,
                        h: 150,
                        color: "#eadbc0",
                        clip: true,
                        children: [],
                      },
                    ],
                  })
                }
              >
                New group
              </button>
              <p>
                Place art or a rule over this page. Use passage controls for
                prose.
              </p>
              <button
                onClick={() =>
                  patch({
                    layers: [
                      ...(t.layers || []),
                      {
                        id: crypto.randomUUID(),
                        page: active?.index || 0,
                        x: t.margin,
                        y: t.margin,
                        w: 125,
                        h: 2,
                        color: t.accent,
                      },
                    ],
                  })
                }
              >
                Add rule
              </button>
              <button
                disabled={!asset}
                onClick={() =>
                  patch({
                    layers: [
                      ...(t.layers || []),
                      {
                        id: crypto.randomUUID(),
                        page: active?.index || 0,
                        x: t.margin,
                        y: t.margin,
                        w: 120,
                        h: 120,
                        asset,
                      },
                    ],
                  })
                }
              >
                Place art
              </button>
              {(t.layers || []).map((l: any, i: number) => (
                <details key={l.id}>
                  <summary>
                    {l.asset ? "Image" : "Layer"} · page {l.page + 1}
                  </summary>
                  <LayerTree
                    item={l}
                    save={(v: any) =>
                      patch({
                        layers: t.layers.map((o: any, j: number) =>
                          i === j ? v : o,
                        ),
                      })
                    }
                  />
                  {fields(
                    l,
                    (values: any) =>
                      patch({
                        layers: t.layers.map((row: any, j: number) =>
                          j === i ? { ...row, ...values } : row,
                        ),
                      }),
                    [
                      ["page", "Page index", 0, pages.length - 1],
                      ["x", "Left", 0, t.w],
                      ["y", "Top", 0, t.h],
                      ["w", "Width", 1, t.w],
                      ["h", "Height", 1, t.h],
                    ],
                  )}
                  <button
                    onClick={() =>
                      patch({
                        layers: t.layers.filter((row: any) => row.id !== l.id),
                      })
                    }
                  >
                    Remove layer
                  </button>
                </details>
              ))}
            </details>
            <h4>Selected passage</h4>
            {select(
              "Arrangement",
              t.structure || d.structure || "work",
              ["work", "flow"],
              (structure: string) => patch({ structure }),
            )}
            {sourcePart && (t.structure || d.structure) === "flow" && (
              <>
                <p>Insert another work after the selected passage.</p>
                <select
                  style={{ width: "100%" }}
                  value={assign}
                  onChange={(e) => assignTo(e.target.value)}
                >
                  <option value="">Select document</option>
                  {order
                    .filter(
                      (k: string) =>
                        (s.design[k]?.structure || book.docs[k].structure) !==
                        "flow",
                    )
                    .map((k: string) => (
                      <option key={k} value={k}>
                        {book.docs[k].title}
                      </option>
                    ))}
                </select>
                <button
                  disabled={!assign}
                  onClick={() =>
                    act("apply_change_set", {
                      label: "Insert document",
                      changes: [
                        {
                          id: assign,
                          patch: {
                            insertAfter: { document: id, part: sourcePart.id },
                          },
                        },
                      ],
                    })
                  }
                >
                  Insert here
                </button>
              </>
            )}
            {t.insertAfter && (
              <button onClick={() => patch({ insertAfter: null })}>
                Remove narrative anchor
              </button>
            )}
            {sourcePart ? (
              <>
                <p>{target.quote}</p>
                <button
                  onClick={() => {
                    const mounted = t.layers?.some(
                      (l: any) => l.sourcePart === target.part,
                    );
                    patch({
                      layers: mounted
                        ? t.layers.filter(
                            (l: any) => l.sourcePart !== target.part,
                          )
                        : [
                            ...(t.layers || []),
                            {
                              id: crypto.randomUUID(),
                              sourcePart: target.part,
                              page: active?.owners?.[id] || 0,
                              x: t.margin,
                              y: t.margin + 95,
                              w: t.w - 2 * t.margin - t.gutter,
                              h: 120,
                              size: t.size,
                              exclude: true,
                            },
                          ],
                    });
                  }}
                >
                  {t.layers?.some((l: any) => l.sourcePart === target.part)
                    ? "Return to flow"
                    : "Move passage to frame"}
                </button>
                <button
                  onClick={() => changePara({ hyphenate: !para.hyphenate })}
                >
                  {para.hyphenate ? "Disable" : "Enable"} English hyphenation
                </button>
                <label>
                  Tab stops · pt
                  <input
                    defaultValue={para.tabs?.join(",")}
                    onBlur={(e) => {
                      const tabs = e.target.value.split(",").map(Number);
                      if (
                        tabs.every((v, i) => v > 0 && (!i || v > tabs[i - 1]))
                      )
                        changePara({ tabs });
                    }}
                  />
                </label>
                {fields(para, changePara, [
                  ["dropLines", "Drop cap lines", 0, 6],
                ])}
                {select(
                  "Paragraph style",
                  para.style || "",
                  ["", ...Object.keys(t.paragraphStyles || {})],
                  (style: string) => changePara({ style }),
                )}
                {select(
                  "Last line",
                  para.lastAlign || "",
                  ["", "left", "center", "right"],
                  (lastAlign: string) =>
                    changePara({ lastAlign: lastAlign || null }),
                )}
                {fields(para, changePara, [
                  ["before", "Space before", 0, 180],
                  ["after", "Space after", 0, 180],
                  ["hanging", "Continuation indent", 0, 180],
                  ["indent", "First line", 0, 180],
                ])}
                {fields(
                  t.parts?.[target.part] || {},
                  (p: any) => patch({ parts: { [target.part]: p } }),
                  [
                    ["size", "Type · pt", 7, 42, 0.5, t.size],
                    ["tracking", "Tracking", -1, 4, 0.1, 0],
                  ],
                )}
                {select(
                  "Alignment",
                  para.align || t.align,
                  ["left", "center", "right", "justify"],
                  (align: string) => changePara({ align }),
                )}
                <button onClick={() => changePara({ keep: !para.keep })}>
                  {para.keep ? "Allow split" : "Keep together"}
                </button>
                <button
                  onClick={() => changePara({ breakBefore: !para.breakBefore })}
                >
                  {para.breakBefore ? "Remove break" : "Start new page"}
                </button>
                <details>
                  <summary>Print references & index</summary>
                  <label>
                    Reference
                    <select
                      value=""
                      onChange={(e) => {
                        if (e.target.value)
                          changePara({
                            references: [
                              ...(para.references ||
                                sourcePart.references ||
                                []),
                              { id: e.target.value },
                            ],
                          });
                      }}
                    >
                      <option value="">Link a work…</option>
                      {s.orders.map((l: string[], v: number) => (
                        <optgroup
                          key={v}
                          label={(s.volumes || book.volumes)[v]}
                        >
                          {l.map((k) => (
                            <option key={k} value={k}>
                              {book.docs[k].title}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                  {(para.references || sourcePart.references || []).map(
                    (ref: any, i: number, refs: any[]) => (
                      <button
                        key={i}
                        onClick={() =>
                          changePara({
                            references: refs.filter((_, n) => n !== i),
                          })
                        }
                      >
                        {book.docs[ref.id]?.title || ref.id} ×
                      </button>
                    ),
                  )}
                  <label>
                    Index terms
                    <input
                      key={target.part}
                      defaultValue={(para.indexTerms || []).join(", ")}
                      onBlur={(e) => {
                        const terms = e.target.value
                          .split(",")
                          .map((t) => t.trim())
                          .filter(Boolean);
                        if (
                          terms.join() != para.indexTerms?.join() &&
                          terms.length + (para.indexTerms?.length || 0) > 0
                        )
                          changePara({ indexTerms: terms });
                      }}
                    />
                  </label>
                </details>
                <details>
                  <summary>Letter adjustments</summary>
                  {target.count > 1 && (
                    <div>
                      <p>
                        This glyph spans {target.count} graphemes. A local edit
                        reshapes the line.
                      </p>
                      <button
                        onClick={() => {
                          const size = Number(
                            prompt(
                              "Size for the cluster",
                              String(para.size || t.size),
                            ),
                          );
                          if (size >= 5 && size <= 100)
                            changePara({
                              letters: Object.fromEntries(
                                Array.from({ length: target.count }, (_, i) => [
                                  target.letter + i,
                                  { size },
                                ]),
                              ),
                            });
                        }}
                      >
                        Size cluster
                      </button>
                      <button
                        onClick={() =>
                          changePara({ features: { liga: false } })
                        }
                      >
                        Separate ligatures
                      </button>
                    </div>
                  )}
                  <label>
                    Character ink
                    <input
                      type="color"
                      key={letter}
                      defaultValue={para.letters?.[letter]?.color || t.ink}
                      onChange={(e) =>
                        changePara({
                          letters: { [letter]: { color: e.target.value } },
                        })
                      }
                    />
                  </label>
                  <label>
                    Character
                    <select
                      value={letter}
                      onChange={(e) => letterTo(+e.target.value)}
                    >
                      {graphemes(displayText(sourcePart.body)).map((c, i) => (
                        <option value={i} key={i}>
                          {i + 1} · {c}
                        </option>
                      ))}
                    </select>
                  </label>
                  {fields(
                    para.letters?.[letter] || {},
                    (data: any) => changePara({ letters: { [letter]: data } }),
                    [
                      ["size", "Size", 5, 100, 0.5, para.size || t.size],
                      ["outline", "Stroke", 0, 5, 0.1, 0],
                      ["angle", "Rotation", -180, 180, 1, 0],
                      ["scale", "Horizontal scale", 0.2, 4, 0.05, 1],
                      ["raise", "Baseline", -40, 40, 0.5, 0],
                      ["kern", "Kerning", -10, 20, 0.1, 0],
                    ],
                  )}
                  <button
                    onClick={() => changePara({ letters: { [letter]: null } })}
                  >
                    Reset character
                  </button>
                </details>
                <textarea
                  key={target.part}
                  defaultValue={sourcePart.body}
                  onSelect={(e) => {
                    const input = e.currentTarget;
                    if (input.value !== sourcePart.body) return;
                    const at = displayText(
                      input.value.slice(0, input.selectionStart),
                    ).length;
                    if (at !== target.caret) pick({ ...target, caret: at });
                  }}
                  aria-label="Copy-fit proposal"
                  id="copy"
                />
                <button
                  onClick={async () => {
                    try {
                      const proof = await api("preview_copyfit", {
                        id,
                        part: sourcePart.id,
                        page: target.page,
                        body: (
                          document.getElementById("copy") as HTMLTextAreaElement
                        ).value,
                      });
                      compareTo(proof.url);
                      tell(proof.affected.length + " affected works");
                    } catch (e: any) {
                      tell(e.message);
                    }
                  }}
                >
                  Preview wording
                </button>
                <button
                  className="outline"
                  onClick={() =>
                    act("stage_copyfit", {
                      id,
                      part: sourcePart.id,
                      body: (
                        document.getElementById("copy") as HTMLTextAreaElement
                      ).value,
                    })
                  }
                >
                  Stage copy-fit proposal
                </button>
              </>
            ) : (
              <p>Select text in the proof to edit a passage.</p>
            )}
          </>
        ) : tab === "Art" ? (
          <>
            <h3>Artwork</h3>
            {book.edition && (
              <button
                disabled={busy}
                onClick={async () => {
                  wait(true);
                  try {
                    const found = await api("list_assets");
                    for (const asset of d.art)
                      if (
                        !found.some(
                          (x: any) => x.id === asset && x.variant === "art",
                        )
                      )
                        await api("fetch_art", { asset });
                    location.reload();
                  } catch (e: any) {
                    tell(e.message);
                  } finally {
                    wait(false);
                  }
                }}
              >
                Fetch this work’s originals
              </button>
            )}
            <label className="upload">
              <Images />
              Upload candidates
              <input
                hidden
                multiple
                type="file"
                accept="image/jpeg,image/webp,image/png"
                onChange={async (e) => {
                  const files = Array.from(e.target.files || []);
                  e.target.value = "";
                  const added: string[] = [];
                  try {
                    for (const file of files) {
                      const k = crypto.randomUUID();
                      const res = await upload(
                        "/media/" + publication + "/art/" + k,
                        {
                          method: "PUT",
                          body: file,
                          headers: { "content-type": file.type },
                        },
                      );
                      if (!res.ok)
                        throw Error("Image upload failed for " + file.name);
                      added.push(k);
                    }
                  } catch (e: any) {
                    tell(e.message);
                  }
                  if (added.length) {
                    await patch({
                      candidates: [...(t.candidates || []), ...added],
                    });
                    choose(added[0]);
                  }
                }}
              />
            </label>
            <button
              className="outline"
              onClick={async () => {
                const k = prompt(
                  "Enter an existing asset ID to link another candidate",
                );
                if (
                  k &&
                  (book.images[k] ||
                    (await api("list_assets")).some(
                      (x: any) => x.id === k && x.variant !== "font",
                    ))
                )
                  patch({
                    candidates: Array.from(
                      new Set([...(t.candidates || []), k]),
                    ),
                  });
                else if (k) tell("Unknown asset ID");
              }}
            >
              Link candidate
            </button>
            <label>
              Placement
              <select
                value={selectSlot}
                onChange={(e) => {
                  slotTo(e.target.value);
                  choose("");
                }}
              >
                <option value="lead">Opener</option>
                {d.slots
                  .slice(d.slots[0]?.role === "inline" ? 0 : 1)
                  .map((a: any, i: number) => (
                    <option key={a.id} value={a.id}>
                      {"Inline " + (i + 1)}
                    </option>
                  ))}
              </select>
            </label>
            {(() => {
              const frame = pages
                .flatMap((p) => p.ops)
                .find((o) => o.owner === id && o.slot === selectSlot);
              if (!frame) return null;
              const save = (update: any) =>
                patch({ placements: { [selectSlot]: update } });
              return (
                <>
                  <ContourEditor
                    key={
                      id +
                      selectSlot +
                      frame.asset +
                      JSON.stringify(frame.contour)
                    }
                    frame={frame}
                    load={load}
                    save={save}
                  />
                  {fields(t.placements?.[selectSlot] || {}, save, [
                    ["clearance", "Wrap gap · pt", 0, 72, 1, 10],
                  ])}
                </>
              );
            })()}
            {selectSlot !== "lead" && (
              <>
                {(() => {
                  const slot = bound.slots.find(
                    (item: any) => item.id === selectSlot,
                  );
                  if (!slot) return null;
                  return (
                    <>
                      <p>
                        {slot.unresolved && (
                          <b>Review {slot.unresolved} anchor · </b>
                        )}
                        {slot.anchor || slot.caption || slot.id}
                      </p>
                      {slot.unresolved &&
                        suggestions(d, slot).map((r: any) => (
                          <button
                            key={r.part}
                            onClick={() =>
                              patch({
                                placements: {
                                  [slot.id]: { anchorPart: r.part },
                                },
                              })
                            }
                          >
                            Use ¶{r.index + 1} · {r.excerpt.slice(0, 70)}
                          </button>
                        ))}
                      <label>
                        Place after
                        <select
                          value={t.placements?.[selectSlot]?.anchorPart || ""}
                          onChange={(e) =>
                            patch({
                              placements: {
                                [selectSlot]: {
                                  anchorPart: e.target.value || null,
                                },
                              },
                            })
                          }
                        >
                          <option value="">Follow source</option>
                          {d.parts.map((p: any, i: number) => (
                            <option key={p.id} value={p.id}>
                              {i + 1} · {p.body.slice(0, 55)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </>
                  );
                })()}
                {select(
                  "Wrap",
                  t.placements?.[selectSlot]?.wrap || "block",
                  ["block", "left", "right", "inner", "outer", "plate"],
                  (wrap: string) =>
                    patch({ placements: { [selectSlot]: { wrap } } }),
                )}
                {fields(
                  t.placements?.[selectSlot] || {},
                  (v: any) => patch({ placements: { [selectSlot]: v } }),
                  [
                    ["width", "Width fraction", 0.2, 0.7, 0.05, 0.46],
                    ["height", "Height", 35, 500, 1, 180],
                  ],
                )}
              </>
            )}
            <details>
              <summary>Wrap offsets</summary>
              {fields(
                t.placements?.[selectSlot]?.offsets || {},
                (v: any) =>
                  patch({ placements: { [selectSlot]: { offsets: v } } }),
                ["top", "bottom", "left", "right"].map((k) => [
                  k,
                  k,
                  0,
                  90,
                  0.5,
                  10,
                ]),
              )}
            </details>
            {asset && (
              <details>
                <summary>Original and adjusted</summary>
                <Split asset={asset} grade={grade} />
              </details>
            )}
            {asset && (
              <details>
                <summary>Renditions and credit</summary>
                <label>
                  Credit
                  <input
                    key={asset}
                    defaultValue={t.metadata?.[asset]?.credit || ""}
                    onBlur={(e) =>
                      patch({
                        metadata: { [asset]: { credit: e.target.value } },
                      })
                    }
                  />
                </label>
                {select(
                  "Registered derivative",
                  t.renditions?.[selectSlot]?.[asset] || "",
                  ["", ...candidates.filter((k) => k !== asset)],
                  (k: string) => {
                    if (
                      !k ||
                      confirm(
                        "Confirm identical framing and registration before transferring the crop.",
                      )
                    )
                      patch({
                        renditions: { [selectSlot]: { [asset]: k || null } },
                      });
                  },
                )}
              </details>
            )}
            {asset && (
              <details>
                <summary>Tone curve and local correction</summary>
                <label>
                  Curve samples
                  <input
                    key={asset}
                    placeholder="0, 0.5, 1"
                    defaultValue={grade.curve?.join(",")}
                    onBlur={(e) => {
                      const curve = e.target.value.split(",").map(Number);
                      if (
                        curve.length >= 2 &&
                        curve.every((v) => v >= 0 && v <= 1)
                      )
                        patch({
                          slotFrames: { [selectSlot]: { [asset]: { curve } } },
                        });
                    }}
                  />
                </label>
                {fields(
                  grade.local?.[0] || {},
                  (v: any) =>
                    patch({
                      slotFrames: {
                        [selectSlot]: {
                          [asset]: {
                            local: [
                              {
                                x: 0.5,
                                y: 0.5,
                                radius: 0.25,
                                ...grade.local?.[0],
                                ...v,
                              },
                            ],
                          },
                        },
                      },
                    }),
                  [
                    ["x", "Center x", 0, 1, 0.01, 0.5],
                    ["y", "Center y", 0, 1, 0.01, 0.5],
                    ["radius", "Radius", 0.01, 1, 0.01, 0.25],
                    ["amount", "Dodge / burn", -1, 1, 0.05, 0],
                  ],
                )}
              </details>
            )}
            <p>Preview available pictures in this frame.</p>
            {asset && (
              <button
                onClick={() =>
                  patch({
                    layers: [
                      ...(t.layers || []),
                      {
                        id: crypto.randomUUID(),
                        asset,
                        slot: selectSlot,
                        x: t.margin,
                        y: t.margin + 90,
                        w: 150,
                        h: 150,
                        page: active?.owners?.[id] || 0,
                        exclude: true,
                      },
                    ],
                  })
                }
              >
                Move to fixed frame
              </button>
            )}
            <div
              className="film"
              onKeyDown={(e) => {
                if (e.key === "Escape") choose("");
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitArt(asset);
                }
                if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
                  e.preventDefault();
                  const i =
                    (candidates.indexOf(asset) +
                      (e.key === "ArrowLeft" ? -1 : 1) +
                      candidates.length) %
                    candidates.length;
                  choose(candidates[i]);
                  (e.currentTarget.children[i] as HTMLElement).focus();
                }
              }}
            >
              {candidates.map((k, i) => (
                <button
                  key={k}
                  aria-label={"Audition " + (i + 1)}
                  className={asset === k ? "picked" : ""}
                  onClick={() => choose(k)}
                >
                  <Media src={url(k)} />
                  {t.favorites?.[k] ? "★" : i + 1}
                </button>
              ))}
            </div>
            {asset && (
              <button
                onClick={() =>
                  act("propose_source", {
                    id,
                    action: "artwork",
                    body: "Review candidate as canonical artwork",
                    target: { slot: selectSlot, asset },
                  })
                }
              >
                Propose to Yarnomancy
              </button>
            )}
            {asset && (
              <button
                onClick={() =>
                  patch({ favorites: { [asset]: !t.favorites?.[asset] } })
                }
              >
                {t.favorites?.[asset] ? "★ Remove favorite" : "☆ Favorite"}
              </button>
            )}
            {alt && (
              <>
                <div className="row">
                  <button onClick={() => choose("")}>Cancel</button>
                  <button className="primary" onClick={() => commitArt(alt)}>
                    Use image
                  </button>
                </div>
                <button
                  onClick={async () => {
                    const r = await act("render_spread", {
                      id,
                      page: active?.owners?.[id] || 0,
                    });
                    if (r) compareTo(r.url);
                  }}
                >
                  Compare saved spread
                </button>
              </>
            )}
            {asset && (
              <>
                <Media className="big" src={url(asset)} />
                <small style={{ overflowWrap: "anywhere" }}>{asset}</small>
                {fields(
                  grade,
                  (v: any) =>
                    patch({ slotFrames: { [selectSlot]: { [asset]: v } } }),
                  [
                    ["zoom", "Crop zoom", 1, 6, 0.1, 1],
                    ["x", "Focus X", 0, 1, 0.05, 0.5],
                    ["y", "Focus Y", 0, 1, 0.05, 0.5],
                    ["hue", "Hue", -180, 180, 1, 0],
                    ["exposure", "Exposure", -3, 3, 0.1, 0],
                    ["temperature", "Temperature", -1, 1, 0.05, 0],
                    ["tint", "Tint", -1, 1, 0.05, 0],
                    ["shadows", "Shadows", -1, 1, 0.05, 0],
                    ["highlights", "Highlights", -1, 1, 0.05, 0],
                    ["sharpen", "Sharpen", 0, 2, 0.1, 0],
                    ["brightness", "Brightness", 0.2, 2, 0.1, 1],
                    ["contrast", "Contrast", 0.2, 2, 0.1, 1],
                    ["saturate", "Saturation", 0, 3, 0.1, 1],
                    ["opacity", "Opacity", 0, 1, 0.05, 1],
                  ],
                )}
                <button
                  onClick={() =>
                    patch({
                      slotFrames: {
                        [selectSlot]: {
                          [asset]: { rotate: ((grade.rotate || 0) + 90) % 360 },
                        },
                      },
                    })
                  }
                >
                  Rotate 90°
                </button>
                <button
                  onClick={() =>
                    patch({
                      slotFrames: {
                        [selectSlot]: { [asset]: { flip: !grade.flip } },
                      },
                    })
                  }
                >
                  Mirror
                </button>
                <button
                  onClick={() => patch({ frames: { [selectSlot]: grade } })}
                >
                  Use adjustments as frame defaults
                </button>
                <button
                  onClick={() => patch({ frames: { [selectSlot]: null } })}
                >
                  Clear frame defaults
                </button>
                <button
                  onClick={() =>
                    patch({ slotFrames: { [selectSlot]: { [asset]: null } } })
                  }
                >
                  <RotateCcw />
                  Reset adjustments
                </button>
                <button
                  onClick={() =>
                    patch({ background: t.background ? null : asset })
                  }
                >
                  {t.background ? "Remove background" : "Use as background"}
                </button>
              </>
            )}
          </>
        ) : (
          <>
            <h3>Design alternatives</h3>
            {!branch ? (
              <>
                <button
                  className="primary"
                  onClick={() => {
                    const label = prompt("Name the alternative");
                    if (label?.trim()) act("create_alternative", { label });
                  }}
                >
                  Try another layout
                </button>
                {Object.entries(s.alternatives || {}).map(
                  ([key, value]: any) => (
                    <div className="row" key={key}>
                      <button onClick={() => switchLayout(key)}>
                        {value.label} · r{value.base}
                      </button>
                      <button
                        title="Discard"
                        onClick={() => {
                          if (confirm("Discard this alternative?"))
                            act("discard_alternative", { alternative: key });
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ),
                )}
                <div className="row">
                  <button
                    disabled={!s.undo?.length || busy}
                    onClick={() => act("undo_layout")}
                  >
                    Undo layout
                  </button>
                  <button
                    disabled={!s.redo?.length || busy}
                    onClick={() => act("redo_layout")}
                  >
                    Redo layout
                  </button>
                </div>
              </>
            ) : (
              <>
                <b>{s.alternatives?.[branch]?.label}</b>
                <p>
                  Layout edits stay in this alternative. Comments are shared.
                </p>
                <button onClick={() => switchLayout("")}>
                  Return to active
                </button>
                <button
                  disabled={busy}
                  onClick={() => act("rebase_alternative")}
                >
                  Rebase on active
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => act("layout_impact")}
                >
                  Compare page changes
                </button>
                {delta && delta.revision === s.revision && (
                  <section>
                    <h4>{delta.changes.length} affected works</h4>
                    {delta.after.map((n: number, i: number) => (
                      <p key={i}>
                        Volume {i + 1} · {delta.before[i] || 0} → {n} pages
                      </p>
                    ))}
                    <button
                      disabled={busy}
                      className="primary"
                      onClick={() =>
                        act("accept_alternative", {}, "Alternative applied")
                      }
                    >
                      Apply to active design
                    </button>
                    {delta.changes.map((c: any) => (
                      <div key={c.id}>
                        <button onClick={() => open(c.id)}>
                          {book.docs[c.id]?.title}
                        </button>
                        <small>
                          {c.locked ? "Locked · " : ""}
                          {c.reasons.join(", ")} · {c.before?.[0] || "–"} →{" "}
                          {c.after?.[0] || "–"}
                        </small>
                      </div>
                    ))}
                  </section>
                )}
              </>
            )}
            <hr />
            <h3>Revision history</h3>
            <p>Compare a stored design against the current work.</p>
            {s.approvals?.[id] && (
              <button
                onClick={async () => {
                  const r = await act("render_spread", {
                    id,
                    revision: s.approvals[id].revision,
                    page: 0,
                  });
                  if (r) compareTo(r.url);
                }}
              >
                See approval · r{s.approvals[id].revision}
              </button>
            )}
            {s.history.length === 0 && <p>Original imported edition</p>}
            {s.history.map((x: any) => (
              <details key={x.revision}>
                <summary>
                  r{x.revision} · {x.label}
                </summary>
                <button
                  onClick={async () => {
                    const r = await act("render_spread", {
                      id,
                      page: pg,
                      revision: x.revision - 1,
                    });
                    if (r) compareTo(r.url);
                  }}
                >
                  See previous proof
                </button>
                <button
                  onClick={() =>
                    act("restore_document", { id, revision: x.revision - 1 })
                  }
                >
                  Restore this design before change
                </button>
              </details>
            ))}
          </>
        )}
      </div>
    </aside>
  );
  return (
    <>
      <header>
        <a className="brand" href="/" title="All publications">
          <Feather />
          Presswright
        </a>
        {branch ? (
          <button
            className="branchTag"
            onClick={() => {
              show("Proof");
              drawer("History");
            }}
          >
            Draft · {s.alternatives?.[branch]?.label}
          </button>
        ) : (
          <div className="book">{book.title}</div>
        )}
        <nav>
          {["Proof", "Storyboard", "Pages", "Artwork", "Production"].map(
            (v, i) => (
              <button
                key={v}
                className={view === v ? "active" : ""}
                onClick={() => {
                  show(v);
                  reportTo(null);
                }}
              >
                {
                  [
                    <BookOpen key="Proof" />,
                    <Layers key="Storyboard" />,
                    <FileText key="Pages" />,
                    <Images key="Artwork" />,
                    <Printer key="Production" />,
                  ][i]
                }
                {v}
              </button>
            ),
          )}
        </nav>

        {config && <button onClick={() => signOut()}>Sign out</button>}
        <span className="save">
          <Check /> r{s.revision}
        </span>
        <button
          className="primary"
          onClick={() => {
            show("Production");
            reportTo(null);
          }}
        >
          Export <ArrowUpRight />
        </button>
      </header>
      <main>
        {left && (
          <aside className="left">
            <div className="pad">
              <small>Publication</small>
              <select
                className="vol"
                value={vol}
                onChange={(e) => {
                  open(s.orders[+e.target.value][0]);
                  search("");
                }}
              >
                {(s.volumes || book.volumes).map(
                  (label: string, index: number) => (
                    <option key={index} value={index}>
                      {label}
                    </option>
                  ),
                )}
              </select>
              <div className="search">
                <Search />
                <input
                  placeholder="Find a document…"
                  value={q}
                  onChange={(e) => search(e.target.value)}
                />
              </div>
              <div className="row">
                <small>Documents</small>
                <em>{list.length}</em>
              </div>
            </div>
            <div className="scroll tree">
              {list.map((x: any, i: number) => (
                <React.Fragment key={x.id}>
                  {(i === 0 ||
                    (list[i - 1].group || list[i - 1].kind) !==
                      (x.group || x.kind)) && (
                    <h5>
                      <button
                        aria-expanded={!collapsed.includes(x.group || x.kind)}
                        onClick={() => toggle("collapsed", x.group || x.kind)}
                      >
                        {collapsed.includes(x.group || x.kind) ? "▸" : "▾"}{" "}
                        {x.group || x.kind}
                      </button>
                    </h5>
                  )}
                  <button
                    style={
                      collapsed.includes(x.group || x.kind)
                        ? { display: "none" }
                        : undefined
                    }
                    id={id === x.id ? "selected" : undefined}
                    onClick={() => open(x.id)}
                  >
                    {x.art[0] ? (
                      <Media
                        onError={(e: any) => {
                          e.currentTarget.style.visibility = "hidden";
                        }}
                        loading="lazy"
                        src={url(s.design[x.id]?.image || x.art[0])}
                      />
                    ) : (
                      <FileText />
                    )}
                    <span>
                      {x.title}
                      <small>
                        {x.kind.replaceAll("-", " ")}
                        {inventory[x.id] &&
                          " · " +
                            inventory[x.id].images +
                            "/" +
                            x.slots.length +
                            " art · " +
                            inventory[x.id].notes +
                            "/" +
                            x.notes.length +
                            " notes" +
                            (inventory[x.id].issues
                              ? " · " + inventory[x.id].issues + " flags"
                              : "")}
                        {s.design[x.id]?.review
                          ? " · " + s.design[x.id].review
                          : ""}
                        {s.design[x.id]?.locked ? " · Locked" : ""}
                      </small>
                    </span>
                    {s.threads.some(
                      (f: any) => f.id === x.id && f.status === "open",
                    ) && <i />}
                  </button>
                </React.Fragment>
              ))}
            </div>
            <button
              className="inbox"
              onClick={() => {
                drawer("Review");
                show("Proof");
                scopeTo("All works");
                F("open");
              }}
            >
              <MessageSquare />
              Open comments{" "}
              <em>
                {s.threads.filter((x: any) => x.status === "open").length}
              </em>
            </button>
          </aside>
        )}
        <div className="main">
          <div className="tools">
            <button title="Documents" onClick={() => L(!left)}>
              <PanelLeft />
            </button>
            <b>{view === "Proof" ? d.title : view}</b>
            {view === "Proof" && (
              <>
                <button
                  title="Design alternatives and undo"
                  onClick={() => drawer("History")}
                >
                  <History />
                </button>
                <button
                  title="Previous work"
                  disabled={!idx}
                  onClick={() => open(order[idx - 1])}
                >
                  <ChevronLeft />
                </button>
                <button
                  title="Next work"
                  disabled={idx === order.length - 1}
                  onClick={() => open(order[idx + 1])}
                >
                  <ChevronRight />
                </button>
                <button
                  className={context ? "active" : ""}
                  title="Read with neighbors"
                  onClick={() => {
                    page(
                      context
                        ? (active?.owners?.[id] ?? 0)
                        : (active?.folio || 1) - 1,
                    );
                    C(!context);
                  }}
                >
                  <Layers />
                </button>
                {select(
                  "View",
                  proofMode,
                  ["Clean", "Reading", "Grayscale", "Binding", "Outline"],
                  modeTo,
                )}
                <button
                  title="Focus proof"
                  onClick={() => {
                    L(!left && !right);
                    R(!left && !right);
                  }}
                >
                  <Maximize />
                </button>
                <button title="Inspector" onClick={() => R(!right)}>
                  <PanelRight />
                </button>
              </>
            )}
          </div>
          {view === "Proof" ? (
            <>
              <div className="desk">
                <div
                  className={"spread " + (single ? "single" : "")}
                  style={{
                    width: zoom + "%",
                    maxWidth: zoom * (single ? 0.56 : 1.11) + "cqh",
                  }}
                >
                  {proofMode === "Outline" ? (
                    <article
                      style={{
                        background: "white",
                        padding: 24,
                        color: "#222",
                      }}
                    >
                      {d.parts.map((o: any) => (
                        <p key={o.id}>
                          <button
                            onClick={() => {
                              focus({
                                part: o.id,
                                quote: o.body,
                                owner: id,
                                page: pages.findIndex((p) =>
                                  p.ops.some((v: any) => v.part === o.id),
                                ),
                              });
                              modeTo("Clean");
                            }}
                          >
                            {o.body}
                          </button>
                        </p>
                      ))}
                    </article>
                  ) : (
                    reading.slice(first, next).map((p, i) => (
                      <Leaf
                        edit={
                          tab === "Adjust" && !busy
                            ? (v: any) => {
                                if (v.owner === id) dragTo(v);
                              }
                            : undefined
                        }
                        proofMode={proofMode}
                        loss={t.gutter}
                        key={p.id + i}
                        p={p}
                        select={(a: any) => {
                          if (typeof a.destination === "number") {
                            C(true);
                            page(a.destination - 1);
                            return;
                          }
                          if (a.letter != null) letterTo(a.letter);
                          if (a.destination?.id) {
                            open(a.destination.id);
                            C(true);
                            page(a.destination.folio - 1);
                            return;
                          }
                          if (!p.id) return;
                          if (a.owner !== id) {
                            go(a.owner);
                            choose("");
                            slotTo("lead");
                            write("");
                          }
                          if (context) page(p.folio - 1);
                          focus(a);
                        }}
                        target={
                          p.id === id || p.owners?.[id] !== undefined
                            ? target
                            : null
                        }
                      />
                    ))
                  )}
                </div>
              </div>
              {dragging && (
                <div
                  className="row"
                  style={{ background: "white", padding: 8 }}
                >
                  Note · {dragging.x}, {dragging.y} pt ·{" "}
                  {pages.flatMap((p) => p.issues).join(" · ")}
                  <button onClick={() => dragTo(null)}>Cancel</button>
                  <button
                    onClick={async () => {
                      if (await patch({ notes: { [dragging.note]: dragging } }))
                        dragTo(null);
                    }}
                  >
                    Place note
                  </button>
                </div>
              )}
              <footer>
                <button
                  title="Single page or spread"
                  onClick={() => S(!single)}
                >
                  {single ? <FileText /> : <BookOpen />}
                  {single ? "Single" : "Spread"}
                </button>
                <div>
                  <button
                    disabled={!pg}
                    onClick={() => visit(Math.max(0, first - 1))}
                  >
                    <ChevronLeft />
                  </button>
                  <button
                    title="Jump to printed page"
                    onClick={() => {
                      const n = Number(
                        prompt("Printed page", String(active?.folio || 1)),
                      );
                      if (n > 0 && n <= total) {
                        C(true);
                        page(n - 1);
                        const k = [...toc]
                          .reverse()
                          .find((x) => x.page <= n)?.id;
                        if (k) go(k);
                      }
                    }}
                  >
                    {context ? "Volume" : "Work"} ·{" "}
                    {reading
                      .slice(first, next)
                      .map((p) => p.folio)
                      .join("–")}{" "}
                    / {total}
                  </button>
                  <button
                    disabled={next >= reading.length}
                    onClick={() => visit(next)}
                  >
                    <ChevronRight />
                  </button>
                </div>
                <div>
                  <button onClick={() => Z(Math.max(50, zoom - 15))}>
                    <Minus />
                  </button>
                  <button onClick={() => Z(100)}>{zoom}%</button>
                  <button onClick={() => Z(Math.min(250, zoom + 15))}>
                    <Plus />
                  </button>
                </div>
              </footer>
            </>
          ) : view === "Pages" ? (
            <div className="scroll">
              <div className="row pagebar">
                <button
                  disabled={!offset}
                  onClick={() => offsetTo(offset - 24)}
                >
                  ← Previous
                </button>
                <b>
                  {offset + 1}–{Math.min(total, offset + 24)} of {total}
                </b>
                <button
                  disabled={offset + 24 >= total}
                  onClick={() => offsetTo(offset + 24)}
                >
                  Next →
                </button>
              </div>
              <div className="grid contacts">
                {tiles.map((p) => (
                  <article
                    key={p.folio}
                    onClick={() => {
                      if (p.id) open(p.id);
                      show("Proof");
                      C(true);
                      page(p.folio - 1);
                    }}
                  >
                    <Leaf p={p} scale={0.65} select={() => {}} />
                    <b>
                      {p.folio} · {p.generated || book.docs[p.id]?.title}
                    </b>
                    <small>
                      {p.issues.length ? p.issues.length + " flags" : ""}
                    </small>
                  </article>
                ))}
              </div>
            </div>
          ) : view === "Production" ? (
            <div className="scroll production">
              <small>
                Volume {vol + 1} · Revision {s.revision}
              </small>
              <h1>Production</h1>
              {branch && (
                <p>
                  Preflight checks this alternative.{" "}
                  <button onClick={() => switchLayout("")}>
                    Return to active for export
                  </button>
                </p>
              )}
              {select(
                "Component",
                component,
                ["Interior", "Cover", "Mask", "Endpaper"],
                partTo,
              )}
              {component === "Endpaper" && (
                <section>
                  <button
                    disabled={!asset && !cover.endAsset}
                    onClick={() =>
                      coverPatch({ endAsset: cover.endAsset ? null : asset })
                    }
                  >
                    {cover.endAsset
                      ? "Remove endpaper"
                      : "Use selected artwork"}
                  </button>
                  {fields(cover, coverPatch, [
                    ["endWidth", "Flat width", 100, 6000, 0.1, t.w * 2],
                    ["endHeight", "Height", 100, 3000, 0.1, t.h],
                  ])}
                  {jacketPage && (
                    <div className="single">
                      <Leaf p={jacketPage} select={() => {}} scale={1} />
                    </div>
                  )}
                </section>
              )}
              {["Cover", "Mask"].includes(component) && (
                <section>
                  <p>
                    Enter dimensions supplied by the bindery, in points. The
                    mask exports a named overprinting plate when a spot ink is
                    specified.
                  </p>
                  <button
                    onClick={() =>
                      coverPatch({
                        confirmation: { stock: s.settings.stock, pages: total },
                      })
                    }
                  >
                    Confirm stock and {total} pages
                  </button>
                  <label>
                    Spot ink
                    <input
                      key={vol}
                      defaultValue={cover.spot || ""}
                      onBlur={(e) =>
                        e.target.value !== (cover.spot || "") &&
                        coverPatch({ spot: e.target.value })
                      }
                    />
                  </label>
                  {fields(cover, coverPatch, [
                    ["boardWidth", "Board width", 100, 3000, 0.1, t.w],
                    ["boardHeight", "Board height", 100, 3000, 0.1, t.h],
                    ["hinge", "Hinge", 0, 144, 0.1, 0],
                    ["turnIn", "Turn-in", 0, 288, 0.1, 0],
                    ["spine", "Spine", 1, 500, 0.01, 0],
                    ["flap", "Flap per side", 0, 700, 0.01, 0],
                    ["size", "Title · pt", 6, 110, 0.5, 28],
                    ["top", "Baseline", 10, t.h, 1, Math.round(t.h * 0.37)],
                  ])}
                  <button
                    onClick={() =>
                      coverPatch({ asset: cover.asset ? null : asset })
                    }
                    disabled={!cover.asset && !asset}
                  >
                    {cover.asset ? "Remove cover art" : "Use selected artwork"}
                  </button>
                  <button
                    onClick={() => coverPatch({ noTitle: !cover.noTitle })}
                  >
                    {cover.noTitle ? "Add title" : "Hide title"}
                  </button>
                  {jacketPage && (
                    <div className="single">
                      <Leaf p={jacketPage} select={() => {}} scale={1} />
                    </div>
                  )}
                </section>
              )}
              <div className="row">
                <h3>Export & preflight</h3>
                {component === "Interior" &&
                  select(
                    "Scope",
                    outputScope,
                    ["Document", "All works"],
                    setOutputScope,
                  )}
              </div>
              <p>
                {component !== "Interior"
                  ? component
                  : outputScope === "Document"
                    ? d.title
                    : order.length + " works in this volume"}
              </p>
              <div className="actions">
                <button
                  disabled={busy}
                  className="primary"
                  onClick={() => act("preflight", output)}
                >
                  <Scan />
                  Preflight
                </button>
                {(component === "Mask"
                  ? ["pdf"]
                  : ["Cover", "Endpaper"].includes(component)
                    ? ["pdf", "x4", "x1a"]
                    : ["pdf", "x4", "x1a", "idml", "archive", "handoff"]
                ).map((format, i) => (
                  <button
                    disabled={busy}
                    className="outline"
                    key={format}
                    onClick={() =>
                      act("queue_export", {
                        format,
                        ...output,
                      })
                    }
                  >
                    {
                      [
                        "Proof PDF",
                        "PDF/X-4",
                        "PDF/X-1a",
                        "IDML",
                        "Archive",
                        "InDesign package",
                      ][i]
                    }
                  </button>
                ))}
              </div>
              <p>
                PDF/X requires original artwork, a printer profile and
                independent validation. Check IDML reflow and linked artwork in
                InDesign.
              </p>
              <details>
                <summary>Supplier profiles</summary>
                <label>
                  Block below minimum PPI
                  <input
                    type="checkbox"
                    checked={!!s.settings.strictPpi}
                    onChange={(e) => settings({ strictPpi: e.target.checked })}
                  />
                </label>
                <button
                  onClick={() => {
                    const name = prompt("Profile name");
                    if (name) {
                      const { profiles, templates, ...profile } = s.settings;
                      const keys = [
                        "w",
                        "h",
                        "bleed",
                        "bleedEdges",
                        "cropMarks",
                        "safe",
                        "gutter",
                        "margin",
                        "signature",
                        "stock",
                        "binding",
                        "minRule",
                        "ppi",
                        "ppiBySlot",
                        "blackText",
                        "inkLimit",
                      ];
                      settings({
                        profiles: {
                          [name]: Object.fromEntries(
                            keys.map((k) => [k, profile[k] ?? null]),
                          ),
                        },
                      });
                    }
                  }}
                >
                  Save current settings
                </button>
                {Object.entries(s.settings.profiles || {}).map(
                  ([k, v]: any) => (
                    <button
                      key={k}
                      onClick={() => settings({ ...v, profile: k })}
                    >
                      Apply {k}
                    </button>
                  ),
                )}
                {select(
                  "Binding",
                  s.settings.binding || "unspecified",
                  ["unspecified", "sewn", "perfect", "case", "saddle"],
                  (binding: string) => settings({ binding }),
                )}
                <label>
                  Small text in black
                  <input
                    type="checkbox"
                    checked={!!s.settings.blackText}
                    onChange={(e) => settings({ blackText: e.target.checked })}
                  />
                </label>
              </details>
              <h3>Production queue</h3>
              {files.map((f) => (
                <a key={f.url} onClick={download} href={f.url}>
                  Download {f.name}
                </a>
              ))}
              <details>
                <summary>Freeze release</summary>
                <button
                  onClick={() => {
                    const label = prompt("Supplier and profile"),
                      body = label && prompt("Validation evidence");
                    if (body)
                      act("freeze_release", {
                        label,
                        body,
                        ids: jobs
                          .filter(
                            (j) =>
                              j.status === "complete" &&
                              j.revision === s.revision &&
                              !j.request?.id,
                          )
                          .map((j) => j.job),
                      });
                  }}
                >
                  Freeze completed volume jobs at r{s.revision}
                </button>
                {Object.entries(s.releases || {}).map(([k, r]: any) => (
                  <section key={k}>
                    r{r.revision} · {r.supplier}
                    {r.outputs.map((o: any) => (
                      <a key={o.job} onClick={download} href={o.url}>
                        Vol. {o.volume + 1} · {o.request.format} ·{" "}
                        {o.sha256.slice(0, 10)}
                      </a>
                    ))}
                  </section>
                ))}
              </details>
              {jobs.length === 0 && (
                <p>
                  Exports run in the background. Each file keeps the revision
                  you selected.
                </p>
              )}
              {jobs.map((j) => (
                <section key={j.job}>
                  <div className="row">
                    <b>
                      {j.format.toUpperCase()} · r{j.revision}
                    </b>
                    <span>{j.status}</span>
                    {j.result?.url && (
                      <>
                        <button onClick={() => reportTo(j.result)}>
                          Report
                        </button>
                        <a onClick={download} download href={j.result.url}>
                          Download ↗
                        </a>
                      </>
                    )}
                  </div>
                  {j.result?.url?.endsWith(".pdf") && (
                    <details>
                      <summary>Inspect actual PDF</summary>
                      {["color", "gray", "proof", "separations"].map(
                        (action) => (
                          <button
                            key={action}
                            onClick={async () => {
                              try {
                                const n = Number(prompt("PDF page", "1"));
                                if (n < 1) return;
                                const r = await api("inspect_output", {
                                  job: j.job,
                                  action,
                                  page: n - 1,
                                });
                                filesTo(r.files);
                                if (action !== "separations")
                                  compareTo(r.files[0].url);
                              } catch (e) {
                                tell(String(e));
                              }
                            }}
                          >
                            {action}
                          </button>
                        ),
                      )}
                    </details>
                  )}
                  {j.result?.error && <p>{j.result.error}</p>}
                </section>
              ))}
              {report && (
                <section>
                  <h3>
                    {report.pages} pages · {report.issues.length} reports
                  </h3>
                  {Object.entries(report.coverage || {}).map(
                    ([k, counts]: any) => (
                      <p key={k}>
                        {counts.placed} / {counts.expected} {k} placed
                      </p>
                    ),
                  )}
                  {report.url && (
                    <a onClick={download} href={report.url} download>
                      Download file ↗
                    </a>
                  )}
                  {report.issues.slice(0, 60).map((v: any, i: number) => (
                    <button
                      key={i}
                      onClick={() => {
                        if (v.id) {
                          open(v.id);
                          if (
                            v.binding &&
                            book.docs[v.id]?.slots.some(
                              (slot: any) => slot.id === v.binding,
                            )
                          ) {
                            slotTo(v.binding);
                            drawer("Art");
                          }
                          C(true);
                          page((v.page || 1) - 1);
                        }
                      }}
                    >
                      {v.page} {book.docs[v.id]?.title} · {v.issues.join(", ")}
                    </button>
                  ))}
                  <details>
                    <summary>Contents</summary>
                    {report.toc.map((x: any) => (
                      <p key={x.page}>
                        {x.page} · {x.title}
                      </p>
                    ))}
                  </details>
                </section>
              )}
              <hr />
              <h3>Volume arrangement</h3>
              {(s.volumes || book.volumes).map((name: string, i: number) => (
                <label key={i + name}>
                  Volume {i + 1}
                  <input
                    defaultValue={name}
                    onBlur={(e) => {
                      if (e.target.value && e.target.value !== name) {
                        const volumes = [...(s.volumes || book.volumes)];
                        volumes[i] = e.target.value;
                        act("apply_change_set", { volumes });
                      }
                    }}
                  />
                </label>
              ))}
              <button
                disabled={idx === 0}
                onClick={() => {
                  const name = prompt("New volume starting with " + d.title);
                  if (!name) return;
                  const orders = structuredClone(s.orders),
                    volumes = [...(s.volumes || book.volumes)];
                  orders.splice(vol + 1, 0, orders[vol].splice(idx));
                  volumes.splice(vol + 1, 0, name);
                  act("apply_change_set", {
                    orders,
                    volumes,
                    label: "Split volume",
                  });
                }}
              >
                Split before current work
              </button>
              <button
                disabled={!vol}
                onClick={() => {
                  const orders = structuredClone(s.orders),
                    volumes = [...(s.volumes || book.volumes)];
                  orders[vol - 1].push(...orders[vol]);
                  orders.splice(vol, 1);
                  volumes.splice(vol, 1);
                  act("apply_change_set", {
                    orders,
                    volumes,
                    label: "Join volumes",
                  });
                }}
              >
                Join previous volume
              </button>
              <h3>Edition geometry</h3>
              {fields({ ...t, ...s.settings }, settings, [
                ["w", "Width · pt", 350, 1000],
                ["h", "Height · pt", 430, 1300],
                ["bleed", "Bleed · pt", 0, 40],
                ["gutter", "Binding allowance · pt", 0, 72],
                ["signature", "Signature multiple", 1, 64, 1, 1],
                ["inkLimit", "Sampled total ink limit · %", 0, 400, 1, 0],
                ["minRule", "Minimum rule · pt", 0, 2, 0.05, 0],
                ["safe", "Type safety · pt", 0, 144, 1, 0],
                ["ppi", "Minimum PPI", 75, 1200],
              ])}
              <hr />
              {["contents", "index", "illustrations", "cropMarks"].map((k) => (
                <label key={k}>
                  Generate {k}
                  <input
                    type="checkbox"
                    checked={!!s.settings[k]}
                    onChange={() => settings({ [k]: !s.settings[k] })}
                  />
                </label>
              ))}
              <details>
                <summary>Edge bleed</summary>
                {fields(
                  s.settings.bleedEdges || {},
                  (v: any) => settings({ bleedEdges: v }),
                  ["top", "bottom", "left", "right"].map((k) => [
                    k,
                    k,
                    0,
                    t.bleed,
                    0.1,
                    t.bleed,
                  ]),
                )}
              </details>
              <label>
                Paper stock
                <input
                  key={s.settings.stock}
                  defaultValue={s.settings.stock}
                  onBlur={(e) =>
                    e.target.value !== s.settings.stock &&
                    settings({ stock: e.target.value })
                  }
                />
              </label>
              <h3>Yarnomancy</h3>
              <details>
                <summary>Propose manuscript arrangement</summary>
                {s.orders.flat().map(
                  (k: string, i: number) =>
                    book.orders.flat()[i] !== k && (
                      <p key={k}>
                        {i + 1}. {book.docs[k].title} · previously{" "}
                        {book.orders.flat().indexOf(k) + 1}
                      </p>
                    ),
                )}
                <button
                  onClick={() =>
                    act("propose_source", {
                      action: "sequence",
                      body: "Review the proposed manuscript order",
                      target: { before: book.orders, after: s.orders },
                    })
                  }
                >
                  Save pending proposal
                </button>
              </details>
              {Object.entries(s.pendingSource || {}).map(([k, v]: any) => (
                <p key={k}>
                  {v.action} · {v.status} · {v.body}
                </p>
              ))}
              <p>
                Source {book.sha.slice(0, 14)} · requires configured adapter
              </p>
              <button
                className="outline"
                onClick={async () => {
                  try {
                    const r = await api("sync_manuscript", {
                      expected: s.revision,
                      action: "pull",
                      preview: true,
                    });
                    if (confirm(refreshMessage(r)))
                      await act("sync_manuscript", {
                        action: "pull",
                        stamp: r.source,
                      });
                  } catch (e) {
                    tell(String(e));
                  }
                }}
              >
                Refresh manuscript
              </button>
              <label className="upload">
                Compare new package
                <input
                  type="file"
                  hidden
                  accept=".json"
                  onChange={async (e) => {
                    try {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const data = {
                        expected: s.revision,
                        package: JSON.parse(await file.text()),
                      };
                      const diff = await api("refresh_package", {
                        ...data,
                        preview: true,
                      });
                      if (confirm(refreshMessage(diff)))
                        await act("refresh_package", {
                          ...data,
                          preview: false,
                        });
                    } catch (e: any) {
                      tell(e.message);
                    }
                  }}
                />
              </label>
              {(s.reconciliation || [])
                .filter((x: any) => !x.resolved)
                .map((item: any) => (
                  <section key={item.key}>
                    <p>{item.reason}</p>
                    {book.docs[item.id] && (
                      <button onClick={() => open(item.id)}>
                        Inspect work
                      </button>
                    )}
                    <button
                      onClick={() =>
                        act("resolve_binding", { binding: item.key })
                      }
                    >
                      Mark checked
                    </button>
                  </section>
                ))}
              {Object.entries(s.proposals).map(([k, v]: any) => (
                <section key={k}>
                  <small>
                    {book.docs[v.id]?.title} ·{" "}
                    {v.source === book.sha ? "Current" : "Stale"}
                  </small>
                  <p>
                    <del>{v.part.body}</del>
                  </p>
                  <p>{v.body}</p>
                  <button
                    onClick={() => act("discard_copyfit", { proposal: k })}
                  >
                    Withdraw
                  </button>
                  <button
                    disabled={
                      !!book.frozen || v.source !== book.sha || !book.edition
                    }
                    onClick={() =>
                      act("sync_manuscript", { action: "push", proposal: k })
                    }
                  >
                    Submit proposed revision
                  </button>
                </section>
              ))}
            </div>
          ) : (
            <div className="scroll grid">
              {view === "Storyboard" && selected.length > 0 && (
                <section>
                  <h3>{selected.length} selected</h3>
                  <button onClick={clear}>Clear</button>
                  <button
                    onClick={() => {
                      const label = prompt("Arrangement name");
                      if (label) act("create_alternative", { label });
                    }}
                  >
                    Start alternative
                  </button>
                  <button
                    onClick={() =>
                      act("apply_change_set", {
                        changes: selected.map((id) => ({
                          id,
                          volume: vol,
                          before: null,
                        })),
                      }).then((r) => r && clear())
                    }
                  >
                    Move to end
                  </button>
                </section>
              )}
              {(view === "Storyboard"
                ? list
                : list.flatMap((x: any) =>
                    Array.from(
                      new Set<string>([
                        ...x.art,
                        ...(s.design[x.id]?.candidates || []),
                      ]),
                    ).map((pic: string) => ({ ...x, pic })),
                  )
              ).map((x: any, i: number) => (
                <article
                  key={x.id + i}
                  draggable={view === "Storyboard"}
                  onDragStart={(e) => e.dataTransfer.setData("text", x.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    const k = e.dataTransfer.getData("text");
                    if (k && k !== x.id) move(k, x.id);
                  }}
                >
                  {!x.pic && (
                    <div className="row">
                      <label>
                        <input
                          type="checkbox"
                          checked={selected.includes(x.id)}
                          onChange={() => toggle("selected", x.id)}
                        />
                        Select
                      </label>
                      {!!selected.length && !selected.includes(x.id) && (
                        <button
                          onClick={() =>
                            act("apply_change_set", {
                              changes: selected.map((id) => ({
                                id,
                                volume: vol,
                                before: x.id,
                              })),
                            }).then((r) => r && clear())
                          }
                        >
                          Move here
                        </button>
                      )}
                    </div>
                  )}
                  <button
                    onClick={() => {
                      open(x.id);
                      if (x.pic) {
                        drawer("Art");
                        choose(x.pic);
                      }
                    }}
                  >
                    {(x.pic || x.art[0]) && (
                      <Media
                        onError={(e: any) => {
                          e.currentTarget.style.visibility = "hidden";
                        }}
                        loading="lazy"
                        src={url(x.pic || s.design[x.id]?.image || x.art[0])}
                      />
                    )}
                    <b>{x.title}</b>
                    <small>
                      {toc.find((r) => r.id === x.id)?.page
                        ? "p. " + toc.find((r) => r.id === x.id).page
                        : ""}
                    </small>
                  </button>
                  <div className="row">
                    <small>{s.design[x.id]?.review || x.kind}</small>
                    {!x.pic && (
                      <div>
                        <button
                          disabled={!i}
                          onClick={() => move(x.id, list[i - 1].id)}
                        >
                          <ArrowUp />
                        </button>
                        <button
                          disabled={i === list.length - 1}
                          onClick={() => move(x.id, list[i + 2]?.id ?? null)}
                        >
                          <ArrowDown />
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
        {right && view === "Proof" && panel}
      </main>
      {compare && (
        <div
          className="compare"
          onClick={() => {
            compareTo("");
            showCurrent("");
          }}
        >
          <button>Close comparison ×</button>
          <div className="proofpair">
            <Media src={compare} />
            {currentProof && <Media src={currentProof} />}
          </div>
        </div>
      )}
      {(msg || busy) && <div className="toast">{busy ? "Working…" : msg}</div>}
    </>
  );
}
function Library() {
  const [items, setItems] = use<any[]>([]),
    [error, setError] = use(""),
    [ready, setReady] = use(false),
    [edition, source] = use(""),
    [busy, setBusy] = use(false);
  useEffect(() => {
    const refresh = () =>
      api("studio")
        .then((r) => {
          setItems(r.publications);
          setReady(true);
        })
        .catch((e) => setError(e.message));
    refresh();
    const t = setInterval(refresh, 10000);
    return () => clearInterval(t);
  }, []);
  async function add(data: any) {
    setBusy(true);
    setError("");
    try {
      const r = await api("create_publication", data);
      location.assign("?publication=" + r.publication);
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <div className="library">
      <header>
        <div className="brand">
          <Feather />
          Presswright
        </div>
      </header>
      <div className="shelf">
        <small>Publishing studio</small>
        <h1>Publications</h1>
        {items.map((row) => (
          <a
            className="volumeCard"
            key={row.publication}
            href={"?publication=" + row.publication}
          >
            <BookOpen />
            <div>
              <b>{row.title}</b>
              <p>
                {row.volumeCount} {row.volumeCount === 1 ? "volume" : "volumes"}{" "}
                · Revision {row.revision} · {row.open} open · {row.ready || 0}{" "}
                ready
              </p>
            </div>
            <ChevronRight />
          </a>
        ))}
        {ready && !items.length && (
          <div className="blank">
            <Layers />
            <h3>No publications yet</h3>
            <p>
              Connect a Yarnomancy edition, open a manuscript package, or ask
              your editing agent to create the first publication.
            </p>
          </div>
        )}
        <section>
          <h3>New publication</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              add({ edition });
            }}
          >
            <input
              required
              placeholder="Yarnomancy edition ID"
              value={edition}
              onChange={(e) => source(e.target.value)}
            />
            <button className="primary" disabled={busy}>
              Connect edition
            </button>
          </form>
          <label className="upload">
            <FileText />
            Open manuscript package (.json)
            <input
              hidden
              type="file"
              accept=".json"
              disabled={busy}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f)
                  try {
                    await add({ package: JSON.parse(await f.text()) });
                  } catch {
                    setError("Select a valid JSON package");
                  }
              }}
            />
          </label>
          <p>
            Agents can also use <code>create_publication</code> over MCP. New
            publications appear here automatically.
          </p>
        </section>
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}
const root = createRoot(document.getElementById("root")!);
connect()
  .then(async (ready) => {
    if (!ready) {
      await signIn();
      return;
    }
    if (
      location.search !== "" &&
      !publication &&
      new URLSearchParams(location.search).get("publication")
    ) {
      location.reload();
      return;
    }
    if (!publication) root.render(<Library />);
    else
      api("open_publication")
        .then(async ({ book: b, state: s }) => {
          book = b;
          initial = s;
          document.title = b.title + " · Presswright";
          const fonts = [
            ...names.map((n) => "/" + n),
            ...[...(b.fonts || []), ...(s.fonts || [])].map(
              (n: string) =>
                "/media/" + publication + "/font/" + encodeURIComponent(n),
            ),
          ];
          const bytes = await Promise.all(
            fonts.map(async (n) => {
              const r = await (n.startsWith("/media/") ? request(n) : fetch(n));
              if (!r.ok) throw Error("Missing font " + n);
              return r.arrayBuffer();
            }),
          );
          init(bytes);
          worker.postMessage({ fonts: bytes });
          root.render(<App />);
        })
        .catch((e) =>
          root.render(
            <div className="shelf">
              <a href="/">All publications</a>
              <p>{String(e)}</p>
            </div>,
          ),
        );
  })
  .catch((e) =>
    root.render(
      <div className="shelf">
        <p>{String(e)}</p>
        <button onClick={() => signIn()}>Sign in</button>
      </div>,
    ),
  );

function LayerTree({ item, save }: any) {
  const children = item.children || [];
  return (
    <details>
      <summary>Transform and group</summary>
      {["x", "y", "w", "h", "angle", "scale", "order", "opacity", "border"].map(
        (k) => (
          <label key={k}>
            {k}
            <input
              type="number"
              step="any"
              key={item[k]}
              defaultValue={item[k]}
              onBlur={(e) => {
                const v = e.target.valueAsNumber;
                if (
                  Number.isFinite(v) &&
                  v !== item[k] &&
                  (!["scale", "w", "h"].includes(k) || v > 0)
                )
                  save({ ...item, [k]: v });
              }}
            />
          </label>
        ),
      )}
      {["clip", "flex", "exclude", "fitHeight", "optional"].map((k) => (
        <label key={k}>
          {k}
          <input
            type="checkbox"
            checked={!!item[k]}
            onChange={() => save({ ...item, [k]: !item[k] })}
          />
        </label>
      ))}
      {["color", "gradient"].map((k) => (
        <label key={k}>
          {k}
          <input
            type="color"
            defaultValue={item[k] || "#ffffff"}
            onBlur={(e) => save({ ...item, [k]: e.target.value })}
          />
        </label>
      ))}
      {item.text && (
        <textarea
          defaultValue={item.text}
          onBlur={(e) => save({ ...item, text: e.target.value })}
        />
      )}
      {children.map((c: any, i: number) => (
        <section key={c.id}>
          <LayerTree
            item={c}
            save={(v: any) =>
              save({
                ...item,
                children: children.map((a: any, j: number) =>
                  i === j ? v : a,
                ),
              })
            }
          />
          <button
            onClick={() =>
              save({ ...item, children: children.filter((o: any) => o !== c) })
            }
          >
            Remove child
          </button>
        </section>
      ))}
      <button
        onClick={() =>
          save({
            ...item,
            children: [
              ...children,
              {
                id: crypto.randomUUID(),
                x: 8,
                y: 18,
                w: 120,
                h: 36,
                text: "Label",
                flex: true,
                right: 8,
              },
            ],
          })
        }
      >
        Add child
      </button>
    </details>
  );
}

function sourceRect(a: any, img: any, ...corners: number[][]) {
  const [x, y, w, h] = crop(a, img),
    g = a.grade;
  const points = corners.map(([X, Y]) => {
    let u = (X - a.x) / a.w,
      v = (Y - a.y) / a.h;
    if (g.flip) u = 1 - u;
    for (let n = 0; n < (((g.rotate || 0) % 360) + 360) % 360; n += 90)
      [u, v] = [v, 1 - u];
    const bound = (q: number) => Math.min(1, Math.max(0, q));
    return [
      (100 * (x + w * bound(u))) / img.width,
      (100 * (y + h * bound(v))) / img.height,
    ];
  });
  const [[l, t], [r, b]] = points;
  return [Math.min(l, r), Math.min(t, b), Math.abs(r - l), Math.abs(b - t)];
}

function Split({ asset, grade }: any) {
  const ref = useRef<HTMLCanvasElement>(null),
    [split, change] = use(0.5);
  useEffect(() => {
    let on = true;
    load(asset)
      .then((img) => {
        if (on) {
          const c = ref.current!,
            ctx = c.getContext("2d")!,
            w = c.width,
            h = c.height;
          ctx.clearRect(0, 0, w, h);
          for (const g of [
            {
              zoom: grade.zoom,
              x: grade.x,
              y: grade.y,
              rotate: grade.rotate,
              flip: grade.flip,
            },
            grade,
          ]) {
            ctx.save();
            if (g === grade) {
              ctx.beginPath();
              ctx.rect(w * split, 0, w, h);
              ctx.clip();
            }
            draw(ctx, { type: "image", grade: g, w, h, x: 0, y: 0 }, img);
            ctx.restore();
          }
        }
        img.close();
      })
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [asset, grade, split]);
  return (
    <>
      <canvas width={560} height={400} style={{ width: "100%" }} ref={ref} />
      <input
        type="range"
        aria-label="Original and adjusted split"
        min={0}
        max={1}
        step={0.01}
        value={split}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </>
  );
}

function refreshMessage(r: any) {
  return [
    r.changed.length + " works changed",
    r.findings.length + " binding findings",
    r.invalidated.length + " approvals affected",
    r.impact
      ? r.impact.before.join(" / ") +
        " → " +
        r.impact.after.join(" / ") +
        " pages · " +
        r.impact.changes.length +
        " affected works"
      : "Composition unavailable · " + r.impactError,
    "Apply this snapshot?",
  ].join("\n");
}
