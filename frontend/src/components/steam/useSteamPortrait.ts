import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SaveSteamPortrait } from "../../../wailsjs/go/backend/App";
import { loadPortraitArt } from "./steamPortraitArtwork";
import { drawPortrait, encodePortrait } from "./steamPortraitCanvas";
import {
  PortraitFormat,
  PortraitInput,
  PortraitOptions,
  PortraitOverflowError,
  PortraitPage,
  buildPortraitPages,
} from "./steamPortraitLayout";

export type PortraitState =
  | { status: "empty" | "loading" }
  | { status: "error"; message: string }
  | { status: "overflow" }
  | {
      status: "ready" | "saving" | "copying" | "saved" | "copied";
      missing: number;
      message: string;
    };

export interface PortraitController {
  readonly state: PortraitState;
  readonly format: PortraitFormat;
  readonly page: PortraitPage | undefined;
  readonly canvasRef: React.RefObject<HTMLCanvasElement>;
  readonly options: PortraitOptions;
  readonly update: (patch: Partial<PortraitOptions>) => void;
  readonly copy: () => Promise<void>;
  readonly goTo: (number: number) => void;
  readonly retry: () => void;
  readonly save: () => Promise<void>;
}

const DEFAULT_OPTIONS: PortraitOptions = {
  format: "story",
  mode: "single",
  style: "classic",
  hidden: new Set<number>(),
  hours: false,
  scores: false,
  summary: false,
  emptyTiers: false,
};

function snapshotInput(input: PortraitInput): PortraitInput {
  return {
    games: [...input.games],
    positions: input.positions ? { ...input.positions } : undefined,
    year: input.year,
    personalPlaytimeKnown: { ...input.personalPlaytimeKnown },
  };
}

function getFormatHeight(format: PortraitFormat): number {
  return format === "story" ? 1920 : 1350;
}

function clearCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) {
    return;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return;
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function countMissingCovers(
  page: PortraitPage,
  art: ReadonlyMap<number, HTMLImageElement | null>
): number {
  const seen = new Set<number>();
  let missing = 0;

  for (const row of page.rows) {
    for (const game of row.games) {
      if (seen.has(game.appid)) {
        continue;
      }
      seen.add(game.appid);
      if (!art.get(game.appid)) {
        missing += 1;
      }
    }
  }

  return missing;
}

function extractFilename(savedPath: string): string {
  const segments = savedPath.split(/[\\/]/);
  return segments[segments.length - 1] || savedPath;
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return typeof err === "string" && err ? err : "Unexpected error.";
}

function isExportableStatus(status: PortraitState["status"]): boolean {
  return status === "ready" || status === "copied" || status === "saved";
}

function isClipboardImageSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard !== "undefined" &&
    typeof navigator.clipboard.write === "function" &&
    typeof ClipboardItem === "function"
  );
}

export function useSteamPortrait(input: PortraitInput): PortraitController {
  const [snapshot] = useState<PortraitInput>(() => snapshotInput(input));
  const [options, setOptions] = useState<PortraitOptions>(() => ({
    ...DEFAULT_OPTIONS,
    hidden: new Set<number>(),
  }));
  const [pageNumber, setPageNumber] = useState<number>(1);
  const [retryToken, setRetryToken] = useState<number>(0);

  const canvasRef = useRef<HTMLCanvasElement>(null) as React.RefObject<HTMLCanvasElement>;
  const mountedRef = useRef<boolean>(true);
  const busyRef = useRef<boolean>(false);
  const renderGenRef = useRef<number>(0);
  const missingRef = useRef<number>(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const layoutResult = useMemo(() => {
    try {
      const pages = buildPortraitPages(snapshot, options);
      return { kind: "ok" as const, pages };
    } catch (err: unknown) {
      if (err instanceof PortraitOverflowError) {
        return { kind: "overflow" as const };
      }
      return { kind: "error" as const, message: toErrorMessage(err) };
    }
  }, [snapshot, options]);

  const page = useMemo<PortraitPage | undefined>(() => {
    if (layoutResult.kind !== "ok" || layoutResult.pages.length === 0) {
      return undefined;
    }
    const clamped = Math.max(1, Math.min(pageNumber, layoutResult.pages.length));
    return layoutResult.pages[clamped - 1];
  }, [layoutResult, pageNumber]);

  const [renderState, setRenderState] = useState<PortraitState>(() => {
    if (layoutResult.kind === "overflow") {
      return { status: "overflow" };
    }
    if (layoutResult.kind === "error") {
      return { status: "error", message: layoutResult.message };
    }
    if (!page) {
      return { status: "empty" };
    }
    return { status: "loading" };
  });

  useEffect(() => {
    const generation = renderGenRef.current + 1;
    renderGenRef.current = generation;

    if (layoutResult.kind === "overflow") {
      clearCanvas(canvasRef.current);
      setRenderState({ status: "overflow" });
      return;
    }
    if (layoutResult.kind === "error") {
      clearCanvas(canvasRef.current);
      setRenderState({ status: "error", message: layoutResult.message });
      return;
    }
    if (!page) {
      clearCanvas(canvasRef.current);
      setRenderState({ status: "empty" });
      return;
    }

    const controller = new AbortController();
    clearCanvas(canvasRef.current);
    setRenderState({ status: "loading" });

    loadPortraitArt(page, controller.signal)
      .then((art) => {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          renderGenRef.current !== generation
        ) {
          return;
        }
        const canvas = canvasRef.current;
        if (!canvas) {
          setRenderState({
            status: "error",
            message: "Preview canvas is unavailable. Retry to render again.",
          });
          return;
        }
        try {
          drawPortrait(canvas, page, art);
        } catch (err: unknown) {
          clearCanvas(canvas);
          setRenderState({
            status: "error",
            message: `Failed to render portrait: ${toErrorMessage(err)}`,
          });
          return;
        }

        const missing = countMissingCovers(page, art);
        missingRef.current = missing;
        setRenderState({ status: "ready", missing, message: "" });
      })
      .catch((err: unknown) => {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          renderGenRef.current !== generation
        ) {
          return;
        }
        clearCanvas(canvasRef.current);
        setRenderState({
          status: "error",
          message: `Failed to load artwork: ${toErrorMessage(err)}`,
        });
      });

    return () => {
      controller.abort();
    };
  }, [layoutResult, page, retryToken]);

  const stateRef = useRef<PortraitState>(renderState);
  stateRef.current = renderState;

  const update = useCallback((patch: Partial<PortraitOptions>) => {
    if (busyRef.current) {
      return;
    }
    setOptions((prev) => ({
      ...prev,
      ...patch,
      hidden: patch.hidden ? new Set(patch.hidden) : new Set(prev.hidden),
    }));
    setPageNumber(1);
  }, []);

  const goTo = useCallback(
    (target: number) => {
      if (busyRef.current || layoutResult.kind !== "ok" || layoutResult.pages.length === 0) {
        return;
      }
      const clamped = Math.max(1, Math.min(Math.trunc(target), layoutResult.pages.length));
      setPageNumber(clamped);
    },
    [layoutResult]
  );

  const retry = useCallback(() => {
    if (busyRef.current) {
      return;
    }
    setRetryToken((prev) => prev + 1);
  }, []);

  const save = useCallback(async (): Promise<void> => {
    if (busyRef.current) {
      return;
    }
    const currentStatus = stateRef.current.status;
    const canvas = canvasRef.current;
    if (!isExportableStatus(currentStatus) || !page || !canvas) {
      return;
    }
    if (typeof SaveSteamPortrait !== "function") {
      setRenderState({
        status: "ready",
        missing: missingRef.current,
        message: "Save PNG is unavailable in this environment.",
      });
      return;
    }

    busyRef.current = true;
    const missing = missingRef.current;
    const targetYear = snapshot.year;
    const targetHeight = getFormatHeight(page.format);
    const targetPage = page.number;

    setRenderState({ status: "saving", missing, message: "Saving PNG..." });

    try {
      const base64 = encodePortrait(canvas);
      const savedPath = await SaveSteamPortrait(
        base64,
        targetYear,
        targetHeight,
        targetPage
      );
      if (!mountedRef.current) {
        return;
      }
      if (!savedPath) {
        setRenderState({ status: "ready", missing, message: "" });
        return;
      }
      const filename = extractFilename(savedPath);
      setRenderState({
        status: "saved",
        missing,
        message: `Saved ${filename}.`,
      });
    } catch (err: unknown) {
      if (!mountedRef.current) {
        return;
      }
      setRenderState({
        status: "ready",
        missing,
        message: `Could not save PNG: ${toErrorMessage(err)}. Check permissions or try a different location.`,
      });
    } finally {
      busyRef.current = false;
    }
  }, [page, snapshot.year]);

  const copy = useCallback(async (): Promise<void> => {
    if (busyRef.current) {
      return;
    }
    const currentStatus = stateRef.current.status;
    const canvas = canvasRef.current;
    if (!isExportableStatus(currentStatus) || !page || !canvas) {
      return;
    }

    const missing = missingRef.current;
    if (!isClipboardImageSupported()) {
      setRenderState({
        status: "ready",
        missing,
        message: "Clipboard image copy is not supported here. Use Save PNG instead.",
      });
      return;
    }

    busyRef.current = true;
    setRenderState({ status: "copying", missing, message: "Copying image..." });

    try {
      const blobPromise = new Promise<Blob>((resolve, reject) => {
        try {
          canvas.toBlob((blob) => {
            if (!blob) {
              reject(new Error("Canvas did not produce a PNG image."));
              return;
            }
            resolve(blob);
          }, "image/png");
        } catch (err: unknown) {
          reject(err);
        }
      });

      const item = new ClipboardItem({ "image/png": blobPromise });
      await navigator.clipboard.write([item]);
      if (!mountedRef.current) {
        return;
      }
      setRenderState({
        status: "copied",
        missing,
        message: "Copied current page image to clipboard.",
      });
    } catch (err: unknown) {
      if (!mountedRef.current) {
        return;
      }
      setRenderState({
        status: "ready",
        missing,
        message: `Could not copy image (${toErrorMessage(err)}). Use Save PNG instead.`,
      });
    } finally {
      busyRef.current = false;
    }
  }, [page]);

  return {
    state: renderState,
    format: options.format,
    page,
    canvasRef,
    options,
    update,
    copy,
    goTo,
    retry,
    save,
  };
}
