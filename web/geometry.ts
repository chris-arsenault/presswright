export function hit(a: any, x: number, y: number) {
  for (const q of a.transforms || []) {
    const r = (-q.angle * Math.PI) / 180,
      c = Math.cos(r),
      s = Math.sin(r);
    const dx = x - q.x,
      dy = y - q.y;
    x = q.x + (dx * c - dy * s) / q.scale;
    y = q.y + dx * s + dy * c;
    if (q.clip && (x < q.x || x > q.x + q.w || y < q.y || y > q.y + q.h))
      return false;
  }
  return (
    x >= a.x &&
    x <= a.x + a.w &&
    y >= a.y - (a.size || 0) &&
    y <= a.y + (a.h ?? 4)
  );
}
export function surface(ctx: any, a: any) {
  for (const q of a.transforms || []) {
    ctx.translate(q.x, q.y);
    ctx.rotate((q.angle * Math.PI) / 180);
    ctx.scale(q.scale, 1);
    ctx.translate(-q.x, -q.y);
    if (q.clip) {
      ctx.beginPath();
      ctx.rect(q.x, q.y, q.w, q.h);
      ctx.clip();
    }
  }
  ctx.globalAlpha *= a.opacity ?? 1;
}
// Corrections operate on unpremultiplied sRGB after decode and framing.
export function correct(ctx: any, g: any, w: number, h: number) {
  if (!(
    g.exposure ||
    g.temperature ||
    g.tint ||
    g.shadows ||
    g.highlights ||
    g.curve ||
    g.sharpen ||
    g.local?.length
  ))
    return;
  const img = ctx.getImageData(0, 0, w, h),
    d = img.data,
    gain = 2 ** (g.exposure || 0);
  const rgb = [
    (g.temperature || 0) * 40,
    (g.tint || 0) * 40,
    -(g.temperature || 0) * 40,
  ];
  for (let i = 0; i < d.length; i += 4) {
    const l = (0.213 * d[i] + 0.715 * d[i + 1] + 0.072 * d[i + 2]) / 255;
    let delta =
      64 * ((g.shadows || 0) * (1 - l) ** 2 + (g.highlights || 0) * l * l);
    for (const b of g.local || []) {
      const r = Math.hypot(
        ((i / 4) % w) / w - b.x,
        Math.floor(i / 4 / w) / h - b.y,
      );
      delta += (b.amount || 0) * 100 * Math.max(0, 1 - r / (b.radius || 0.1));
    }
    for (let k = 0; k < 3; k++) {
      const n = Math.min(
        1,
        Math.max(0, (d[i + k] * gain + rgb[k] + delta) / 255),
      );
      const curve = g.curve || [0, 1],
        u = n * (curve.length - 1),
        j = Math.floor(u);
      d[i + k] =
        255 * (curve[j] + (u - j) * ((curve[j + 1] ?? curve[j]) - curve[j]));
    }
  }
  if (g.sharpen) {
    const src = d.slice(),
      stride = w * 4;
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++)
        for (let k = 0; k < 3; k++) {
          const i = y * stride + x * 4 + k;
          d[i] +=
            g.sharpen *
            (src[i] -
              (src[i - 4] + src[i + 4] + src[i - stride] + src[i + stride]) /
                4);
        }
  }
  ctx.putImageData(img, 0, 0);
}
