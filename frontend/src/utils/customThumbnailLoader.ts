import { ReadCustomThumbnailImage } from "../../wailsjs/go/backend/App";

export interface ResolvedCustomImageResult {
  readonly url: string;
  readonly error: string | null;
}

const DIRECT_URL_PREFIXES = ["data:", "http://", "https://", "/cache/", "blob:"];

export function isDirectImageUrl(path: string): boolean {
  const lower = path.toLowerCase();
  return DIRECT_URL_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function formatErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  const cleaned = raw.replace(/^Error:\s*/i, "").trim();
  return cleaned || fallback;
}

export async function resolveCustomThumbnailSource(
  customImagePath?: string
): Promise<ResolvedCustomImageResult> {
  if (!customImagePath) {
    return { url: "", error: null };
  }
  if (isDirectImageUrl(customImagePath)) {
    return { url: customImagePath, error: null };
  }
  try {
    const dataUrl = await ReadCustomThumbnailImage(customImagePath);
    if (!dataUrl) {
      return {
        url: "",
        error: "Selected image file could not be loaded. Please choose another file.",
      };
    }
    return { url: dataUrl, error: null };
  } catch (err: unknown) {
    return {
      url: "",
      error: formatErrorMessage(
        err,
        "Selected image file could not be loaded. Please choose another file."
      ),
    };
  }
}

export function loadThumbnailImageElement(
  src: string,
  timeoutMs = 8000
): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const settle = (result: HTMLImageElement | null) => {
      if (timer) clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(result);
    };

    timer = setTimeout(() => settle(null), timeoutMs);
    if (!src.toLowerCase().startsWith("data:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => settle(img);
    img.onerror = () => settle(null);
    img.src = src;
  });
}
