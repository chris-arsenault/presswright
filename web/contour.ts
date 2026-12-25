export type Point = [number, number];
export const rectangle: Point[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
export function ellipse(): Point[] {
  return Array.from({ length: 24 }, (_, i) => [
    0.5 + 0.5 * Math.cos((i * Math.PI) / 12),
    0.5 + 0.5 * Math.sin((i * Math.PI) / 12),
  ]);
}

// Sample horizontal bands conservatively. Interior holes are intentionally
// excluded from the available line measure to keep reading order unambiguous.
export function trace(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  threshold = 32,
): Point[] {
  const left: Point[] = [],
    right: Point[] = [];
  const step = Math.max(1, Math.ceil(h / 24));
  for (let y = 0; y < h; y += step) {
    let first = w,
      last = -1;
    for (let j = y; j < Math.min(h, y + step); j++)
      for (let i = 0; i < w; i++) {
        if (data[(j * w + i) * 4 + 3] < threshold) continue;
        first = Math.min(first, i);
        last = Math.max(last, i);
      }
    if (last < 0) continue;
    const a = y / h,
      b = Math.min(1, (y + step) / h);
    left.push([first / w, a], [first / w, b]);
    right.push([(last + 1) / w, a], [(last + 1) / w, b]);
  }
  if (!left.length) throw Error("No opaque pixels in this crop");
  return left.concat(right.reverse());
}

export function transformPoint(
  px: number,
  py: number,
  transforms: Array<{ x: number; y: number; angle?: number; scale?: number }>,
): Point {
  let x = px,
    y = py;
  for (let i = transforms.length - 1; i >= 0; i--) {
    const q = transforms[i];
    const rad = ((q.angle || 0) * Math.PI) / 180;
    const c = Math.cos(rad),
      s = Math.sin(rad);
    const sx = (x - q.x) * (q.scale || 1);
    const sy = y - q.y;
    x = q.x + sx * c - sy * s;
    y = q.y + sx * s + sy * c;
  }
  return [x, y];
}

export function blocked(
  frame: any,
  top: number,
  bottom: number,
): [number, number] | null {
  const gap = frame.clearance ?? 8;
  const poly: Point[] = frame.contour || rectangle;
  const transforms: Array<{ x: number; y: number; angle?: number; scale?: number }> =
    frame.transforms?.length
      ? frame.transforms
      : frame.angle || (frame.scale && frame.scale !== 1)
        ? [{ x: frame.x, y: frame.y, angle: frame.angle || 0, scale: frame.scale || 1 }]
        : [];

  if (transforms.length) {
    const worldPoly: Point[] = poly.map(([px, py]) =>
      transformPoint(frame.x + px * frame.w, frame.y + py * frame.h, transforms),
    );
    const lo = top - (frame.offsets?.bottom ?? gap);
    const hi = bottom + (frame.offsets?.top ?? gap);
    const xs: number[] = [];
    for (let i = 0; i < worldPoly.length; i++) {
      const [x, y] = worldPoly[i],
        [u, v] = worldPoly[(i + 1) % worldPoly.length];
      if (y >= lo && y <= hi) xs.push(x);
      if (y !== v) {
        for (const at of [lo, hi]) {
          const r = (at - y) / (v - y);
          if (r >= 0 && r <= 1) xs.push(x + (u - x) * r);
        }
      }
    }
    if (!xs.length) return null;
    return [
      Math.min(...xs) - (frame.offsets?.left ?? gap),
      Math.max(...xs) + (frame.offsets?.right ?? gap),
    ];
  }

  const lo = (top - (frame.offsets?.bottom ?? gap) - frame.y) / frame.h,
    hi = (bottom + (frame.offsets?.top ?? gap) - frame.y) / frame.h;
  if (hi < 0 || lo > 1) return null;
  const xs: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const [x, y] = poly[i],
      [u, v] = poly[(i + 1) % poly.length];
    if (y >= lo && y <= hi) xs.push(x);
    if (y !== v)
      for (const at of [lo, hi]) {
        const r = (at - y) / (v - y);
        if (r >= 0 && r <= 1) xs.push(x + (u - x) * r);
      }
  }
  if (!xs.length) return null;
  return [
    frame.x + frame.w * Math.min(...xs) - (frame.offsets?.left ?? gap),
    frame.x + frame.w * Math.max(...xs) + (frame.offsets?.right ?? gap),
  ];
}
export function lineRegions(
  left: number,
  right: number,
  top: number,
  height: number,
  frames: any[],
  minWidth = 48,
) {
  let intervals = [[left, right]];
  for (const frame of frames) {
    const span = blocked(frame, top, top + height);
    if (!span) continue;
    const [x, end] = span;
    intervals = intervals.flatMap(([a, b]) => {
      if (x >= b || end <= a) return [[a, b]];
      return [
        [a, x],
        [end, b],
      ].filter(([l, r]) => r > l);
    });
  }
  return intervals
    .map(([a, b]) => ({ x: a, w: b - a }))
    .filter((seg) => seg.w >= minWidth);
}
export function lineRegion(
  left: number,
  right: number,
  top: number,
  height: number,
  frames: any[],
) {
  const all = lineRegions(left, right, top, height, frames, 0.01);
  const best = all.sort((a, b) => b.w - a.w)[0];
  return best || { x: left, w: 0 };
}
