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

export function needsPixelGrade(g: any): boolean {
  return !!(
    g &&
    (g.exposure ||
      g.temperature ||
      g.tint ||
      g.shadows ||
      g.highlights ||
      g.curve ||
      g.sharpen ||
      g.local?.length)
  );
}

// Ordered grading pipeline matching s6:
// exposure / white balance / tone / local dodge-burn (isotropic) / curve -> brightness / contrast / saturate / hue -> sharpen.
export function correct(ctx: any, g: any, w: number, h: number) {
  if (!needsPixelGrade(g)) return;
  const img = ctx.getImageData(0, 0, w, h),
    d = img.data,
    gain = 2 ** (g.exposure || 0);
  const wb = [
    (g.temperature || 0) * 40,
    (g.tint || 0) * 40,
    -(g.temperature || 0) * 40,
  ];
  const brightness = g.brightness ?? 1;
  const contrast = g.contrast ?? 1;
  const saturate = g.saturate ?? 1;
  const hueRad = ((g.hue || 0) * Math.PI) / 180;
  const cosH = Math.cos(hueRad),
    sinH = Math.sin(hueRad);
  const aspect = w / Math.max(1, h);

  for (let i = 0; i < d.length; i += 4) {
    const px = (i / 4) % w;
    const py = Math.floor(i / 4 / w);
    const l = (0.213 * d[i] + 0.715 * d[i + 1] + 0.072 * d[i + 2]) / 255;
    let delta =
      64 * ((g.shadows || 0) * (1 - l) ** 2 + (g.highlights || 0) * l * l);
    for (const b of g.local || []) {
      const r = Math.hypot((px / w - b.x) * aspect, py / h - b.y);
      delta += (b.amount || 0) * 100 * Math.max(0, 1 - r / (b.radius || 0.1));
    }
    const curve = g.curve || [0, 1];
    let r = 0,
      gr = 0,
      bl = 0;
    for (let k = 0; k < 3; k++) {
      let n = Math.min(1, Math.max(0, (d[i + k] * gain + wb[k] + delta) / 255));
      const u = n * (curve.length - 1),
        j = Math.floor(u);
      n = curve[j] + (u - j) * ((curve[j + 1] ?? curve[j]) - curve[j]);
      n = ((n * brightness - 0.5) * contrast + 0.5);
      if (k === 0) r = n;
      else if (k === 1) gr = n;
      else bl = n;
    }
    if (saturate !== 1) {
      const lum = 0.2126 * r + 0.7152 * gr + 0.0722 * bl;
      r = lum + (r - lum) * saturate;
      gr = lum + (gr - lum) * saturate;
      bl = lum + (bl - lum) * saturate;
    }
    if (hueRad !== 0) {
      const nr =
        r * (0.213 + cosH * 0.787 - sinH * 0.213) +
        gr * (0.715 - cosH * 0.715 - sinH * 0.715) +
        bl * (0.072 - cosH * 0.072 + sinH * 0.928);
      const ng =
        r * (0.213 - cosH * 0.213 + sinH * 0.143) +
        gr * (0.715 + cosH * 0.285 + sinH * 0.14) +
        bl * (0.072 - cosH * 0.072 - sinH * 0.283);
      const nb =
        r * (0.213 - cosH * 0.213 - sinH * 0.787) +
        gr * (0.715 - cosH * 0.715 + sinH * 0.715) +
        bl * (0.072 + cosH * 0.928 + sinH * 0.072);
      r = nr;
      gr = ng;
      bl = nb;
    }
    d[i] = Math.min(255, Math.max(0, Math.round(r * 255)));
    d[i + 1] = Math.min(255, Math.max(0, Math.round(gr * 255)));
    d[i + 2] = Math.min(255, Math.max(0, Math.round(bl * 255)));
  }
  if (g.sharpen) {
    const src = d.slice(),
      stride = w * 4;
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++)
        for (let k = 0; k < 3; k++) {
          const i = y * stride + x * 4 + k;
          d[i] = Math.min(
            255,
            Math.max(
              0,
              src[i] +
                g.sharpen *
                  (src[i] -
                    (src[i - 4] + src[i + 4] + src[i - stride] + src[i + stride]) /
                      4),
            ),
          );
        }
  }
  ctx.putImageData(img, 0, 0);
}
