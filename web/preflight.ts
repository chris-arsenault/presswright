import { crop, style, type Page } from "./engine";
import { audit } from "./bindings";

export interface EffectivePpi {
  ppiX: number;
  ppiY: number;
  min: number;
  threshold: number;
  ok: boolean;
}

export function computeEffectivePpi(
  op: any,
  naturalWidth: number,
  naturalHeight: number,
  threshold = 300,
): EffectivePpi | null {
  if (!naturalWidth || !naturalHeight || !op?.w || !op?.h) return null;
  const [, , cw, ch] = crop(op, { width: naturalWidth, height: naturalHeight });
  const turn = (op.grade?.rotate || 0) % 180 === 90;
  const fw = turn ? op.h : op.w;
  const fh = turn ? op.w : op.h;
  const ppiX = Math.floor((cw * 72) / Math.max(1, fw));
  const ppiY = Math.floor((ch * 72) / Math.max(1, fh));
  const min = Math.min(ppiX, ppiY);
  return { ppiX, ppiY, min, threshold, ok: min >= threshold };
}

export interface DiagnosticItem {
  id: string;
  folio?: number;
  pageIndex?: number;
  severity: "error" | "review";
  issues: string[];
  target?: { owner: string; slot?: string; note?: string; part?: string };
}

export function runLocalPreflight(
  book: any,
  state: any,
  pages: Page[],
  docs: any[],
  dimensions?: Record<string, { width: number; height: number }>,
): DiagnosticItem[] {
  const out: DiagnosticItem[] = [];
  const ids = docs.map((d) => d.id).filter(Boolean);
  const cov = audit(book, state, pages, ids);
  for (const item of cov.issues) {
    out.push({
      id: item.id,
      severity: "error",
      issues: item.issues,
    });
  }
  for (const r of state.reconciliation || []) {
    if (!r.resolved) {
      out.push({
        id: r.id || "",
        severity: "error",
        issues: [`Unresolved source reconciliation · ${r.reason || r.message || r.key}`],
      });
    }
  }
  for (const p of pages) {
    const pageIssues = [...(p.issues || [])];
    const safe = Number(state.settings?.safe || 0);
    const minRule = Number(state.settings?.minRule || 0);
    for (const op of p.ops) {
      if (
        safe > 0 &&
        op.type === "text" &&
        !op.furniture &&
        (op.x < safe ||
          op.x + op.w > p.w - safe ||
          op.y - op.size < safe ||
          op.y > p.h - safe)
      ) {
        pageIssues.push(`Unsafe type margin · ${op.part || op.owner}`);
      }
      if (
        minRule > 0 &&
        op.type === "box" &&
        !op.proofOnly &&
        op.w > 0 &&
        op.h > 0 &&
        Math.min(op.w, op.h) < minRule
      ) {
        pageIssues.push(`Thin rule (${Math.min(op.w, op.h).toFixed(2)} pt < ${minRule} pt)`);
      }
      if (op.type === "image" && op.asset && dimensions?.[op.asset]) {
        const doc = book.docs?.[op.owner];
        const t = style(doc || { id: "" }, state);
        const threshold = Number(t.ppiBySlot?.[op.slot] ?? t.ppi ?? 300);
        const ppi = computeEffectivePpi(
          op,
          dimensions[op.asset].width,
          dimensions[op.asset].height,
          threshold,
        );
        if (ppi && !ppi.ok) {
          pageIssues.push(
            `Low effective PPI · ${op.slot} (${ppi.min} < ${ppi.threshold})`,
          );
        }
      }
    }
    const dedup = [...new Set(pageIssues)];
    if (dedup.length) {
      const blocking = dedup.some((msg) =>
        /^(Missing|Unmatched|Outside trim|Geometry lock|Overset|Container overflow|Unsafe type|Low effective PPI|Unresolved)/i.test(
          msg,
        ),
      );
      out.push({
        id: p.id || Object.keys(p.owners || {})[0] || "",
        folio: p.folio,
        pageIndex: p.index,
        severity: blocking ? "error" : "review",
        issues: dedup,
      });
    }
  }
  return out;
}
