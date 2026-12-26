import { QueryClient } from "@tanstack/react-query";
import { config, fetchMedia, request, upload } from "./session";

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
  invalidateAssetCache(name);
}

export async function downloadFile(href: string) {
  if (!config) {
    window.open(href, "_blank");
    return;
  }
  try {
    const blob = await fetchMedia(href);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = href.split("/").pop() || "output";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  } catch {
    // Ignore aborted or unauthorized downloads.
  }
}

// Deduplicated, bounded media caches (zero retry storms on rapid scrubbing).
const blobs = new Map<string, Blob>();
const inflightBlobs = new Map<string, Promise<Blob>>();
const failedUntil = new Map<string, number>();
const mediaObjectUrls = new Map<string, string>();
const decodedImages = new Map<string, Promise<HTMLImageElement>>();
let heldBytes = 0;

// Bounded natural-dimension cache for art inspection and effective PPI.
const artDimensions = new Map<string, { width: number; height: number }>();
const MAX_DIMENSION_ENTRIES = 512;
const MAX_BLOB_BYTES = 96 * 1024 * 1024;
const MAX_DECODED_IMAGES = 128;
const FAILURE_TTL_MS = 30_000;

export function invalidateAssetCache(asset: string) {
  const encoded = encodeURIComponent(asset);
  for (const key of [...blobs.keys()]) {
    if (key.endsWith("/" + encoded)) {
      heldBytes -= blobs.get(key)?.size || 0;
      blobs.delete(key);
    }
  }
  for (const key of [...failedUntil.keys()]) {
    if (key.endsWith("/" + encoded)) failedUntil.delete(key);
  }
  for (const key of [...mediaObjectUrls.keys()]) {
    if (key.endsWith("/" + encoded)) {
      URL.revokeObjectURL(mediaObjectUrls.get(key)!);
      mediaObjectUrls.delete(key);
    }
  }
  for (const key of [...decodedImages.keys()]) {
    if (key.endsWith("/" + encoded)) decodedImages.delete(key);
  }
  artDimensions.delete(asset);
}

export function clearProxyCache() {
  blobs.clear();
  inflightBlobs.clear();
  failedUntil.clear();
  for (const url of mediaObjectUrls.values()) URL.revokeObjectURL(url);
  mediaObjectUrls.clear();
  decodedImages.clear();
  heldBytes = 0;
  artDimensions.clear();
}

export function getCachedDimensions(asset: string): { width: number; height: number } | undefined {
  return artDimensions.get(asset);
}

function recordDimensions(asset: string, width: number, height: number) {
  if (!width || !height) return;
  artDimensions.set(asset, { width, height });
  while (artDimensions.size > MAX_DIMENSION_ENTRIES) {
    const oldest = artDimensions.keys().next().value;
    if (oldest === undefined) break;
    artDimensions.delete(oldest);
  }
}

export function fetchMediaBlob(path: string): Promise<Blob> {
  const existing = blobs.get(path);
  if (existing) return Promise.resolve(existing);

  const failExpiry = failedUntil.get(path);
  if (failExpiry && Date.now() < failExpiry) {
    return Promise.reject(Error("Missing artwork"));
  }

  const inflight = inflightBlobs.get(path);
  if (inflight) return inflight;

  const task = fetchMedia(path)
    .then((blob) => {
      failedUntil.delete(path);
      if (!blobs.has(path) && blob.size <= 24 * 1024 * 1024) {
        blobs.set(path, blob);
        heldBytes += blob.size;
        while (heldBytes > MAX_BLOB_BYTES) {
          const first = blobs.entries().next().value;
          if (!first) break;
          heldBytes -= first[1].size;
          blobs.delete(first[0]);
        }
      }
      return blob;
    })
    .catch((err) => {
      failedUntil.set(path, Date.now() + FAILURE_TTL_MS);
      throw err;
    })
    .finally(() => {
      inflightBlobs.delete(path);
    });

  inflightBlobs.set(path, task);
  return task;
}

export async function loadMediaUrl(path: string): Promise<string> {
  const existing = mediaObjectUrls.get(path);
  if (existing) return existing;
  const blob = await fetchMediaBlob(path);
  const again = mediaObjectUrls.get(path);
  if (again) return again;
  const url = URL.createObjectURL(blob);
  mediaObjectUrls.set(path, url);
  return url;
}

export function loadImage(
  asset: string,
  variant: "proxy" | "art" = "proxy",
): Promise<HTMLImageElement> {
  const path = mediaUrl(asset, variant);
  const existing = decodedImages.get(path);
  if (existing) return existing;

  const task = loadMediaUrl(path)
    .then(
      (url) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.decoding = "async";
          img.onload = () => {
            recordDimensions(asset, img.naturalWidth, img.naturalHeight);
            resolve(img);
          };
          img.onerror = () => reject(Error("Failed to decode artwork"));
          img.src = url;
        }),
    )
    .catch((err) => {
      decodedImages.delete(path);
      throw err;
    });

  decodedImages.set(path, task);
  while (decodedImages.size > MAX_DECODED_IMAGES) {
    const oldest = decodedImages.keys().next().value;
    if (oldest === undefined) break;
    decodedImages.delete(oldest);
  }
  return task;
}

export async function loadArtDimensions(
  asset: string,
  signal?: AbortSignal,
): Promise<{ width: number; height: number }> {
  const cached = artDimensions.get(asset);
  if (cached) return cached;
  const img = await loadImage(asset, "proxy");
  signal?.throwIfAborted();
  return { width: img.naturalWidth, height: img.naturalHeight };
}

export async function loadBitmap(asset: string, signal?: AbortSignal): Promise<ImageBitmap> {
  const blob = await fetchMediaBlob(mediaUrl(asset, "proxy"));
  signal?.throwIfAborted();
  return createImageBitmap(blob);
}
