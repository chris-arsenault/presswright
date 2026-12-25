import fontkit from "@pdf-lib/fontkit";

let sources: Uint8Array[] = [];
const faces = new Map<string, any>(),
  metrics = new Map<string, number>();
export type Recipe = {
  features?: Record<string, boolean>;
  axes?: Record<string, number>;
  language?: string;
};
export function registerFaces(bytes: ArrayBuffer[]) {
  sources = bytes.map((b) => new Uint8Array(b));
  faces.clear();
  metrics.clear();
}
export function faceAt(index: number, axes?: Recipe["axes"]): any {
  const key = JSON.stringify([index, axes]);
  if (!faces.has(key)) {
    if (!sources[index]) throw Error("Unknown typeface " + index);
    const face =
      axes && Object.keys(axes).length
        ? faceAt(index).getVariation(axes)
        : fontkit.create(sources[index]);
    faces.set(key, face);
  }
  return faces.get(key);
}
export function describe(index: number) {
  const f = faceAt(index),
    permissions = f["OS/2"]?.fsType || {};
  return {
    index,
    name: f.fullName,
    features: f.availableFeatures as string[],
    axes: f.variationAxes || {},
    permissions,
    restricted: !!(permissions.noEmbedding || permissions.bitmapOnly),
  };
}
export function shape(
  text: string,
  index: number,
  size: number,
  tracking: number,
  recipe: Recipe,
) {
  const f = faceAt(index, recipe.axes),
    scale = size / f.unitsPerEm;
  const run = f.layout(
    text,
    { ...recipe.features },
    undefined,
    recipe.language,
  );
  let x = 0;
  const glyphs = run.glyphs.map((g: any, i: number) => {
    const { xOffset, yOffset, xAdvance } = run.positions[i];
    const item = {
      id: g.id,
      x: x + xOffset * scale,
      y: -yOffset * scale,
      advance: xAdvance * scale + tracking,
      codePoints: g.codePoints,
    };
    x += item.advance;
    return item;
  });
  return { glyphs, w: x, scale, axes: recipe.axes };
}
export function measureRun(
  value: string,
  f: number,
  size: number,
  tracking: number,
  recipe: Recipe,
) {
  const key = JSON.stringify([value, f, size, tracking, recipe]);
  if (metrics.size > 45000) metrics.clear();
  if (!metrics.has(key))
    metrics.set(key, shape(value, f, size, tracking, recipe).w);
  return metrics.get(key)!;
}
// Convert the typeface's y-up quadratic and cubic outlines to common page coordinates.
export function outline(
  op: any,
  emit: (cmd: string, values: number[]) => void,
) {
  const run = op.run,
    f = faceAt(op.font, run.axes);
  for (const g of run.glyphs) {
    let x = 0,
      y = 0;
    for (const command of f.getGlyph(g.id).path.commands) {
      const values = command.args.map((v: number, i: number) =>
        i % 2 ? op.y + g.y - v * run.scale : op.x + g.x + v * run.scale,
      );
      if (command.command === "quadraticCurveTo") {
        const [cx, cy, xe, ye] = values;
        emit("bezierCurveTo", [
          (x + 2 * cx) / 3,
          (y + 2 * cy) / 3,
          (xe + 2 * cx) / 3,
          (ye + 2 * cy) / 3,
          xe,
          ye,
        ]);
      } else emit(command.command, values);
      if (values.length) {
        x = values.at(-2);
        y = values.at(-1);
      }
    }
  }
}
