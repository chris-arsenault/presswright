import {
  PDFName,
  PDFOperator as Op,
  PDFNumber,
  concatTransformationMatrix,
  rectangle,
  clip,
  endPath,
  pushGraphicsState,
  popGraphicsState,
} from "pdf-lib";
import { fonts } from "../web/engine";
import { outline } from "../web/typography";
export function transform(page: any, x: any, b: number, h: number) {
  page.pushOperators(pushGraphicsState());
  for (const q of x.transforms || []) {
    const X = q.x + b,
      Y = h + b - q.y,
      r = (-(q.angle || 0) * Math.PI) / 180,
      scale = q.scale ?? 1,
      c = Math.cos(r),
      s = Math.sin(r);
    page.pushOperators(
      concatTransformationMatrix(
        c * scale,
        s * scale,
        -s,
        c,
        X - X * c * scale + Y * s,
        Y - X * s * scale - Y * c,
      ),
    );
    if (q.clip)
      page.pushOperators(rectangle(X, Y - q.h, q.w, q.h), clip(), endPath());
  }
  return () => page.pushOperators(popGraphicsState());
}
export function plate(pdf: any, page: any, p: any, b: number, ink: string) {
  const ctx = pdf.context;
  const tint = ctx.obj({
    FunctionType: 2,
    Domain: [0, 1],
    C0: [0, 0, 0, 0],
    C1: [0, 0, 0, 1],
    N: 1,
  });
  const sep = ctx.obj(["Separation", PDFName.of(ink), "DeviceCMYK", tint]);
  const res = page.node.Resources();
  res.set(PDFName.of("ColorSpace"), ctx.obj({ Finish: sep }));
  res.set(
    PDFName.of("ExtGState"),
    ctx.obj({ Over: ctx.obj({ OP: true, op: true, OPM: 1 }) }),
  );
  const op = (name: string, ...args: any[]) =>
    page.pushOperators(
      Op.of(
        name as any,
        args.map((v) =>
          typeof v === "number" ? PDFNumber.of(v) : PDFName.of(v),
        ),
      ),
    );
  op("q");
  op("gs", "Over");
  op("cs", "Finish");
  op("scn", 1);
  for (const o of p.ops) {
    const restore = transform(page, o, b, p.h);
    try {
      if (o.type === "box") {
        op("re", o.x + b, p.h + b - o.y - o.h, o.w, o.h);
        op("f");
        continue;
      }
      if (o.type !== "text") throw Error("Finishing requires vector marks");
      if (o.run) {
        outline(o, (cmd, values) => {
          const [x1, y1, x2, y2, x3, y3] = values.map((n, i) =>
            i % 2 ? p.h + b - n : n + b,
          );
          if (cmd === "moveTo") op("m", x1, y1);
          if (cmd === "lineTo") op("l", x1, y1);
          if (cmd === "bezierCurveTo") op("c", x1, y1, x2, y2, x3, y3);
          if (cmd === "closePath") op("h");
        });
      } else {
        let x = 0,
          y = 0;
        for (const c of fonts[o.font].getPath(o.text, b + o.x, o.y, o.size, {
          kerning: true,
          features: { liga: false, rlig: false },
          letterSpacing: (o.tracking || 0) / o.size,
        }).commands) {
          const Y = p.h + b;
          if (c.type === "Z") {
            op("h");
            continue;
          }
          if (c.type === "M" || c.type === "L")
            op(c.type === "M" ? "m" : "l", c.x, Y - c.y);
          if (c.type === "C")
            op("c", c.x1, Y - c.y1, c.x2, Y - c.y2, c.x, Y - c.y);
          if (c.type === "Q")
            op(
              "c",
              (x + 2 * c.x1) / 3,
              Y - (y + 2 * c.y1) / 3,
              (c.x + 2 * c.x1) / 3,
              Y - (c.y + 2 * c.y1) / 3,
              c.x,
              Y - c.y,
            );
          x = c.x;
          y = c.y;
        }
      }
      if (o.outline) {
        op("CS", "Finish");
        op("SCN", 1);
        op("w", o.outline);
        op("B");
      } else {
        op("f");
      }
    } finally {
      restore();
    }
  }
  op("Q");
}

// Read CMYK in bounded chunks. Report sampled peak coverage separately from
// measured plate density or a supplier's independent preflight.
export async function inkCoverage(pdf: string, limit: number, profile: string) {
  if (!Number.isFinite(limit) || limit < 1 || limit > 400)
    throw Error("Use a total ink limit from 1 to 400 percent");
  const { spawn } = await import("node:child_process");
  const child = spawn(
    "gs",
    [
      "-q",
      "-dSAFER",
      "-dBATCH",
      "-dNOPAUSE",
      "-dUseTrimBox",
      "-sDEVICE=bitcmyk",
      "-dGrayValues=256",
      "-r96",
      "-sOutputICCProfile=" + profile,
      "-sOutputFile=-",
      pdf,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const status = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  let max = 0,
    total = 0,
    sum = 0;
  for await (const chunk of child.stdout)
    for (const value of chunk) {
      sum += value;
      if (++total % 4 === 0) {
        max = Math.max(max, sum);
        sum = 0;
      }
    }
  if ((await status) !== 0 || total === 0 || total % 4)
    throw Error("Cannot inspect process coverage");
  const peak = Math.round((max * 1000) / 255) / 10;
  if (peak > limit)
    throw Error("Sampled total ink " + peak + "% exceeds " + limit + "%");
  return { peak, limit, dpi: 96 };
}
