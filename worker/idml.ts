import fs from "node:fs";
import type JSZip from "jszip";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { fonts, draw, type Page } from "../web/engine";
const esc = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const ns =
  'xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="8.0"';
function geometry(w: number, h: number) {
  return (
    '<PathGeometry><GeometryPathType PathOpen="false"><PathPointArray>' +
    ["0 0", "0 " + h, w + " " + h, w + " 0"]
      .map(
        (p) =>
          '<PathPointType Anchor="' +
          p +
          '" LeftDirection="' +
          p +
          '" RightDirection="' +
          p +
          '"/>',
      )
      .join("") +
    "</PathPointArray></GeometryPathType></PathGeometry>"
  );
}
// Independent line frames intentionally preserve manual breaks through handoff.
export async function writeIdml(
  zip: JSZip,
  pages: Page[],
  file: (k: string) => string,
  issues: any[],
  links?: JSZip,
) {
  zip.file("mimetype", "application/vnd.adobe.indesign-idml-package", {
    compression: "STORE",
  });
  zip.file(
    "META-INF/container.xml",
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>',
  );
  let map =
      "<Document " +
      ns +
      ' Self="d" ActiveLayer="layer"><Layer Self="layer" Name="Presswright"/>',
    stories = "",
    seq = 0;
  function component(kind: string, path: string, data: string) {
    zip.file(
      path,
      '<?xml version="1.0" encoding="UTF-8"?><idPkg:' +
        kind +
        " " +
        ns +
        ">" +
        data +
        "</idPkg:" +
        kind +
        ">",
    );
    return "<idPkg:" + kind + ' src="' + path + '"/>';
  }
  const colors = new Set<string>();
  for (const p of pages)
    for (const o of p.ops) if (o.color) colors.add(o.color);
  map += component(
    "Graphic",
    "Resources/Graphic.xml",
    [...colors]
      .map(
        (k) =>
          '<Color Self="Color/' +
          k.slice(1) +
          '" Name="' +
          k.slice(1) +
          '" Model="Process" Space="RGB" ColorValue="' +
          [1, 3, 5].map((i) => parseInt(k.slice(i, i + 2), 16)).join(" ") +
          '"/>',
      )
      .join(""),
  );
  map += component(
    "Preferences",
    "Resources/Preferences.xml",
    '<DocumentPreference FacingPages="false" PageWidth="' +
      pages[0].w +
      '" PageHeight="' +
      pages[0].h +
      '" PagesPerDocument="' +
      pages.length +
      '"/>',
  );
  map += component(
    "Styles",
    "Resources/Styles.xml",
    '<RootCharacterStyleGroup Self="cg"><CharacterStyle Self="CharacterStyle/$ID/[No character style]" Name="$ID/[No character style]"/><CharacterStyle Self="CharacterStyle/Presswright" Name="Presswright"/></RootCharacterStyleGroup><RootParagraphStyleGroup Self="pg"><ParagraphStyle Self="ParagraphStyle/Presswright" Name="Presswright" Hyphenation="false"/></RootParagraphStyleGroup>',
  );
  map += component(
    "MasterSpread",
    "MasterSpreads/MasterSpread_master.xml",
    '<MasterSpread Self="master" Name="A-Presswright" NamePrefix="A" BaseName="Presswright" PageCount="1"><Page Self="masterPage" GeometricBounds="0 0 ' +
      pages[0].h +
      " " +
      pages[0].w +
      '" ItemTransform="1 0 0 1 0 0"/></MasterSpread>',
  );
  for (const p of pages) {
    if (
      p.ops.some(
        (o) =>
          o.gradient ||
          o.transforms?.some((t: any) => t.clip) ||
          o.run ||
          o.contour ||
          o.opacity < 1,
      )
    )
      issues.push({
        page: p.folio,
        issues: [
          "Review IDML · clipping, gradients, contours, opacity or glyph shaping may differ",
        ],
      });
    const sid = "s" + p.folio;
    let items =
      '<Page Self="p' +
      p.folio +
      '" Name="' +
      p.folio +
      '" AppliedMaster="master" GeometricBounds="0 0 ' +
      p.h +
      " " +
      p.w +
      '" ItemTransform="1 0 0 1 0 0"/>';
    for (const o of p.ops) {
      const uid = "u" + ++seq,
        isText = o.type === "text",
        x = o.x,
        y = o.y - (isText ? o.size : 0),
        w = isText ? o.w + o.size : o.w,
        h = isText ? o.size * 1.6 : o.h;
      let matrix = [1, 0, 0, 1, x, y];
      for (const q of [...(o.transforms || [])].reverse()) {
        const r = (q.angle * Math.PI) / 180,
          c = Math.cos(r),
          s = Math.sin(r),
          [a, b, d, e, X, Y] = matrix;
        matrix = [
          c * q.scale * a - s * b,
          s * q.scale * a + c * b,
          c * q.scale * d - s * e,
          s * q.scale * d + c * e,
          q.x + c * q.scale * (X - q.x) - s * (Y - q.y),
          q.y + s * q.scale * (X - q.x) + c * (Y - q.y),
        ];
      }
      const tag =
        ' Self="' +
        uid +
        '" ItemLayer="layer" ItemTransform="' +
        matrix.join(" ") +
        '" StrokeWeight="0"';
      const props = "<Properties>" + geometry(w, h) + "</Properties>",
        color = "Color/" + o.color?.slice(1);
      if (isText) {
        const f = fonts[o.font],
          family = esc(f.getEnglishName("fontFamily") || "Serif"),
          face = esc(f.getEnglishName("fontSubfamily") || "Regular");
        stories += component(
          "Story",
          "Stories/Story_" + uid + ".xml",
          '<Story Self="t' +
            uid +
            '"><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/Presswright"><CharacterStyleRange AppliedCharacterStyle="CharacterStyle/Presswright" PointSize="' +
            o.size +
            '" Tracking="' +
            Math.round((1000 * (o.tracking || 0)) / o.size) +
            '" FillColor="' +
            color +
            '" FontStyle="' +
            face +
            '"><Properties><AppliedFont type="string">' +
            family +
            "</AppliedFont></Properties><Content>" +
            esc(o.text) +
            "</Content></CharacterStyleRange></ParagraphStyleRange></Story>",
        );
        items +=
          "<TextFrame" +
          tag +
          ' ParentStory="t' +
          uid +
          '" PreviousTextFrame="n" NextTextFrame="n" ContentType="TextType">' +
          props +
          '<TextFramePreference FirstBaselineOffset="FixedHeight" MinimumFirstBaselineOffset="' +
          o.size +
          '"/></TextFrame>';
      } else if (o.asset) {
        if (!fs.existsSync(file(o.asset))) {
          issues.push({
            id: p.id,
            page: p.folio,
            issues: ["Missing IDML art " + o.asset],
          });
          continue;
        }
        const image = await loadImage(fs.readFileSync(file(o.asset)));
        const c = createCanvas(Math.ceil(w * 3), Math.ceil(h * 3)),
          ctx = c.getContext("2d");
        ctx.scale(c.width / w, c.height / h);
        draw(ctx, { ...o, transforms: [], x: 0, y: 0 }, image);
        const png = c.toBuffer("image/png");
        links?.file("Links/" + uid + ".png", png);
        items +=
          "<Rectangle" +
          tag +
          ' ContentType="GraphicType">' +
          props +
          '<Image Self="i' +
          uid +
          '" ImageTypeName="PNG" ItemTransform="1 0 0 1 0 0"><Properties><GraphicBounds Left="0" Top="0" Right="' +
          w +
          '" Bottom="' +
          h +
          '"/><Contents><![CDATA[' +
          png.toString("base64") +
          "]]></Contents></Properties>" +
          (links
            ? '<Link Self="link' +
              uid +
              '" LinkResourceURI="file:Links/' +
              uid +
              '.png" LinkResourceFormat="PNG" LinkClassID="35039"/>'
            : "") +
          "</Image></Rectangle>";
      } else
        items +=
          "<Rectangle" +
          tag +
          ' FillColor="' +
          color +
          '">' +
          props +
          "</Rectangle>";
    }
    map += component(
      "Spread",
      "Spreads/Spread_" + sid + ".xml",
      '<Spread Self="' + sid + '" PageCount="1">' + items + "</Spread>",
    );
  }
  zip.file(
    "designmap.xml",
    '<?xml version="1.0" encoding="UTF-8"?><?aid style="50" type="document" readerVersion="6.0" featureSet="257" product="8.0(370)"?>' +
      map +
      stories +
      "</Document>",
  );
}
