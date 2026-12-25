import {
  beginText,
  endText,
  setTextRenderingMode,
  TextRenderingMode,
  showText,
  setFontAndSize,
  setTextMatrix,
  PDFOperator,
  PDFName,
  PDFHexString,
  moveTo,
  lineTo,
  appendBezierCurve,
  closePath,
  fill,
  fillAndStroke,
  setLineWidth,
  setStrokingColor,
  pushGraphicsState,
  popGraphicsState,
  setFillingColor,
  endMarkedContent,
} from "pdf-lib";
import { outline } from "../web/typography";

// PDF/X supports static vector outlines. Preserve the source string with ActualText.
export function drawRun(
  page: any,
  op: any,
  bleed: number,
  height: number,
  color: any,
  font: any,
) {
  const tag = PDFOperator.of("BDC" as any, [
    PDFName.of("Span"),
    page.doc.context.obj({ ActualText: PDFHexString.fromText(op.text) }),
  ]);
  const ref = page.node.newFontDictionary(font.name, font.ref);
  const natural = font.widthOfTextAtSize(op.text, op.size);
  const ops = [
    pushGraphicsState(),
    tag,
    beginText(),
    setTextRenderingMode(TextRenderingMode.Invisible),
    setFontAndSize(ref, op.size),
    setTextMatrix(
      natural ? op.w / natural : 1,
      0,
      0,
      1,
      op.x + bleed,
      height + bleed - op.y,
    ),
    showText(font.encodeText(op.text)),
    endText(),
    endMarkedContent(),
    popGraphicsState(),
    pushGraphicsState(),
    setFillingColor(color),
    ...(op.outline ? [setStrokingColor(color), setLineWidth(op.outline)] : []),
  ];
  outline(op, (cmd, values) => {
    const [x, y, x2, y2, x3, y3] = values.map((n, i) =>
      i % 2 ? height + bleed - n : n + bleed,
    );
    if (cmd === "moveTo") ops.push(moveTo(x, y));
    if (cmd === "lineTo") ops.push(lineTo(x, y));
    if (cmd === "bezierCurveTo")
      ops.push(appendBezierCurve(x, y, x2, y2, x3, y3));
    if (cmd === "closePath") ops.push(closePath());
  });
  page.pushOperators(...ops, op.outline ? fillAndStroke() : fill(), popGraphicsState());
}
