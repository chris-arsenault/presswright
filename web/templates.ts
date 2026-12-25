// Reusable regions reference positions or roles, never another work's local IDs.
export function promote(layers: any[], doc: any) {
  return layers.map((item) => {
    const { sourcePart, asset, anchor, children, ...region } = item;
    if (sourcePart)
      region.partIndex = doc.parts.findIndex((p: any) => p.id === sourcePart);
    if (anchor)
      region.anchorIndex = doc.parts.findIndex((p: any) => p.id === anchor);
    if (asset)
      region.slotIndex =
        region.slot === "lead"
          ? 0
          : doc.slots.findIndex(
              (o: any) => o.id === region.slot || o.asset === asset,
            );
    if (children) region.children = promote(children, doc);
    return region;
  });
}

export type MeasureLinesFn = (
  text: string,
  limit: number,
  font: number,
  size: number,
) => string[];

function estimateChildHeight(child: any, doc: any, measureLines?: MeasureLinesFn): number {
  if (child.h) return child.h;
  const fs = child.size || 12;
  const leading = child.leading || 1.25;
  let content = child.text;
  if (!content && child.sourcePart) {
    const src = doc.parts?.find((p: any) => p.id === child.sourcePart);
    content = src?.body || "";
  }
  if (content) {
    const clean = String(content).replace(/[*_`#]/g, "");
    const lines =
      child.w && measureLines
        ? measureLines(clean, child.w, child.font || 0, fs).length
        : child.w
          ? Math.max(1, Math.ceil((clean.length * fs * 0.55) / Math.max(12, child.w)))
          : 1;
    return Math.ceil(lines * fs * leading);
  }
  return fs;
}

export function instantiate(
  layers: any[],
  doc: any,
  style: any,
  measureLines?: MeasureLinesFn,
) {
  return layers.flatMap((item) => {
    const layer = { ...item };
    if (layer.slot)
      layer.asset =
        (layer.slot === "lead" ? style.image : style.images?.[layer.slot]) ||
        layer.asset;
    const part = (i: number) => doc.parts[i]?.id;
    if (layer.partIndex != null) layer.sourcePart = part(layer.partIndex);
    if (layer.anchorIndex != null) layer.anchor = part(layer.anchorIndex);
    if (layer.slotIndex != null) {
      const slot = doc.slots[layer.slotIndex];
      layer.asset =
        slot &&
        (layer.slotIndex === 0 && slot.role !== "inline"
          ? style.image || slot.asset
          : style.images?.[slot.id] || slot.asset);
      layer.slot =
        slot &&
        (layer.slotIndex === 0 && slot.role !== "inline" ? "lead" : slot.id);
    }
    if (
      (layer.partIndex != null && !layer.sourcePart) ||
      (layer.slotIndex != null && !layer.asset) ||
      (layer.anchorIndex != null && !layer.anchor)
    ) {
      if (layer.optional) return [];
      layer.missing = true;
    }
    if (layer.children)
      layer.children = instantiate(layer.children, doc, style, measureLines);
    if (layer.fitHeight && layer.children)
      layer.h =
        Math.max(
          layer.minimum || 0,
          ...layer.children.map(
            (o: any) => (o.y || 0) + estimateChildHeight(o, doc, measureLines),
          ),
        ) + (layer.padding || 0);
    return [layer];
  });
}
