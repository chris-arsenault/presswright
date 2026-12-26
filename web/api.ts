import { QueryClient } from "@tanstack/react-query";
import { config, request, upload } from "./session";

export const queries = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 30000 } },
});

export function getPublicationId(): string | null {
  return new URLSearchParams(location.search).get("publication");
}

export function mediaUrl(asset: string, variant: "proxy" | "art" | "font" = "proxy"): string {
  const pub = getPublicationId();
  return `/media/${pub}/${variant}/${encodeURIComponent(asset)}`;
}

export function yarnMediaUrl(asset: string): string {
  return `/media/yarn/${encodeURIComponent(asset)}`;
}

export async function send(op: string, args: Record<string, any> = {}): Promise<any> {
  const publication = args.publication !== undefined ? args.publication : getPublicationId();
  let payload = JSON.stringify({ ...args, publication });
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (config?.staging && new Blob([payload]).size >= 700 * 1024) {
    const ticket = await request("/api/manifest", { method: "POST" });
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
  let value = await res.json();
  if (config?.staging && value.presswrightTransfer) {
    const downloadRes = await fetch(value.presswrightTransfer, {
      credentials: "omit",
      redirect: "error",
    });
    if (!downloadRes.ok) throw Error("Snapshot transfer failed");
    value = await downloadRes.json();
  }
  if (value.error) throw Error(value.error);
  return value;
}

export function api(op: string, args: Record<string, any> = {}): Promise<any> {
  const pub = getPublicationId();
  return ["studio", "state", "read_jobs", "list_assets", "read_review_findings"].includes(op)
    ? queries.fetchQuery({
        queryKey: [pub, op, args],
        queryFn: () => send(op, args),
      })
    : send(op, args);
}

function normalizeAssetMime(variant: "art" | "proxy" | "font", name: string, file: File): string {
  const lowerName = (name || file.name || "").toLowerCase();
  if (variant === "font") {
    return lowerName.endsWith(".otf") ? "font/otf" : "font/ttf";
  }
  const rawType = (file.type || "").split(";")[0].trim().toLowerCase();
  if (rawType === "image/jpeg" || rawType === "image/jpg") return "image/jpeg";
  if (rawType === "image/png") return "image/png";
  if (rawType === "image/webp") return "image/webp";
  if (lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")) return "image/jpeg";
  if (lowerName.endsWith(".webp")) return "image/webp";
  return "image/png";
}

export async function uploadAsset(variant: "art" | "proxy" | "font", name: string, file: File) {
  const path = mediaUrl(name, variant);
  const res = await upload(path, {
    method: "PUT",
    headers: { "content-type": normalizeAssetMime(variant, name, file) },
    body: file,
  });
  if (!res.ok && res.status !== 409) throw Error(`Upload failed (${res.status})`);
}

export async function downloadFile(href: string) {
  if (!config) {
    window.open(href, "_blank");
    return;
  }
  const response = await request(href);
  if (!response.ok) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await response.blob());
  link.download = href.split("/").pop() || "output";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

// Bounded byte-budgeted proxy blob cache; canvases own and close decoded bitmaps.
const proxies = new Map<string, Blob>();
let heldBytes = 0;

// Bounded natural-dimension cache for full-resolution art inspection.
const artDimensions = new Map<string, { width: number; height: number }>();
const MAX_DIMENSION_ENTRIES = 512;

export function clearProxyCache() {
  proxies.clear();
  heldBytes = 0;
  artDimensions.clear();
}

export async function loadArtDimensions(
  asset: string,
  signal?: AbortSignal,
): Promise<{ width: number; height: number }> {
  const cached = artDimensions.get(asset);
  if (cached) return cached;
  const res = await request(mediaUrl(asset, "art"), { signal });
  if (!res.ok) throw Error("Missing artwork");
  const blob = await res.blob();
  signal?.throwIfAborted();
  const bmp = await createImageBitmap(blob);
  try {
    const dims = { width: bmp.width, height: bmp.height };
    artDimensions.set(asset, dims);
    while (artDimensions.size > MAX_DIMENSION_ENTRIES) {
      const oldest = artDimensions.keys().next().value;
      if (oldest === undefined) break;
      artDimensions.delete(oldest);
    }
    return dims;
  } finally {
    bmp.close();
  }
}

export async function loadBitmap(asset: string, signal?: AbortSignal): Promise<ImageBitmap> {
  let blob = proxies.get(asset);
  if (!blob) {
    const res = await request(mediaUrl(asset, "proxy"), { signal });
    if (!res.ok) throw Error("Missing artwork");
    blob = await res.blob();
    if (!proxies.has(asset) && blob.size <= 24 * 1024 * 1024) {
      proxies.set(asset, blob);
      heldBytes += blob.size;
      while (heldBytes > 64 * 1024 * 1024) {
        const first = proxies.entries().next().value;
        if (!first) break;
        heldBytes -= first[1].size;
        proxies.delete(first[0]);
      }
    }
  }
  signal?.throwIfAborted();
  return createImageBitmap(blob);
}
