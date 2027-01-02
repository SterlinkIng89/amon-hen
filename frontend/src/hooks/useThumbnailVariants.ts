import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DeleteTagThumbnailVariant,
  DuplicateTagThumbnailVariant,
  GetTagPlaylistConfig,
  ListTagThumbnailVariants,
  RenameTagThumbnailVariant,
  SaveTagThumbnailVariant,
  SetActiveTagThumbnailVariant,
} from "../../wailsjs/go/backend/App";
import { backend } from "../../wailsjs/go/models";
import { TagThumbnailConfig, ThumbnailVariant } from "../types";
import {
  parseThumbnailVariant,
  parseThumbnailVariants,
} from "../utils/tagConfigParser";

export type ThumbnailVariantsLoadState =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "ready" }
  | { readonly status: "error"; readonly message: string };

export interface UseThumbnailVariantsResult {
  readonly variants: readonly ThumbnailVariant[];
  readonly activeVariant: ThumbnailVariant | null;
  readonly activeVariantId: string | null;
  readonly loadedTag: string | null;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly loadState: ThumbnailVariantsLoadState;
  readonly reload: () => Promise<void>;
  readonly createVariant: (config: TagThumbnailConfig) => Promise<ThumbnailVariant>;
  readonly saveVariant: (
    variantId: string,
    config: TagThumbnailConfig,
    targetTag?: string,
  ) => Promise<ThumbnailVariant>;
  readonly duplicateVariant: (variantId: string) => Promise<ThumbnailVariant>;
  readonly renameVariant: (variantId: string, name: string) => Promise<ThumbnailVariant>;
  readonly deleteVariant: (variantId: string) => Promise<void>;
  readonly activateVariant: (variantId: string) => Promise<ThumbnailVariant>;
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function upsertVariant(
  list: readonly ThumbnailVariant[],
  next: ThumbnailVariant,
): ThumbnailVariant[] {
  const idx = list.findIndex((v) => v.id === next.id);
  if (idx < 0) return [...list, next];
  const copy = [...list];
  copy[idx] = next;
  return copy;
}

function parseRequiredVariant(raw: unknown): ThumbnailVariant {
  const parsed = parseThumbnailVariant(raw);
  if (!parsed) {
    throw new Error("Invalid thumbnail variant returned by backend");
  }
  return parsed;
}

export function useThumbnailVariants(tag: string): UseThumbnailVariantsResult {
  const cleanTag = tag.trim();

  const [variants, setVariants] = useState<readonly ThumbnailVariant[]>([]);
  const [activeVariantId, setActiveVariantId] = useState<string | null>(null);
  const [loadedTag, setLoadedTag] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<ThumbnailVariantsLoadState>({
    status: "idle",
  });
  const [actionError, setActionError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const activeTagRef = useRef(cleanTag);
  activeTagRef.current = cleanTag;
  const requestIdRef = useRef(0);
  const variantsRef = useRef(variants);
  variantsRef.current = variants;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadForTag = useCallback(async (targetTag: string): Promise<void> => {
    const reqId = ++requestIdRef.current;

    if (!targetTag) {
      setVariants([]);
      setActiveVariantId(null);
      setLoadedTag(null);
      setActionError(null);
      setLoadState({ status: "idle" });
      return;
    }

    setLoadedTag(null);
    setVariants([]);
    setActiveVariantId(null);
    setActionError(null);
    setLoadState({ status: "loading" });

    try {
      const [rawList, rawCfg] = await Promise.all([
        ListTagThumbnailVariants(targetTag),
        GetTagPlaylistConfig(targetTag),
      ]);

      if (!isMountedRef.current || requestIdRef.current !== reqId) {
        return;
      }

      const parsedList = parseThumbnailVariants(rawList);
      const preferredActiveId =
        typeof rawCfg?.active_thumbnail_variant_id === "string"
          ? rawCfg.active_thumbnail_variant_id.trim()
          : "";
      const resolvedActiveId =
        preferredActiveId && parsedList.some((v) => v.id === preferredActiveId)
          ? preferredActiveId
          : (parsedList[0]?.id ?? null);

      setVariants(parsedList);
      setActiveVariantId(resolvedActiveId);
      setLoadedTag(targetTag);
      setLoadState({ status: "ready" });
    } catch (err: unknown) {
      if (!isMountedRef.current || requestIdRef.current !== reqId) {
        return;
      }
      setVariants([]);
      setActiveVariantId(null);
      setLoadedTag(targetTag);
      setLoadState({ status: "error", message: getErrorMessage(err) });
    }
  }, []);

  useEffect(() => {
    void loadForTag(cleanTag);
  }, [cleanTag, loadForTag]);

  const reload = useCallback(async (): Promise<void> => {
    await loadForTag(activeTagRef.current);
  }, [loadForTag]);

  const runVariantAction = useCallback(
    async <T,>(
      targetTag: string | undefined,
      action: (effectiveTag: string, isCurrentTag: () => boolean) => Promise<T>,
    ): Promise<T> => {
      const effectiveTag = (targetTag ?? activeTagRef.current).trim();
      if (!effectiveTag) {
        throw new Error("tag cannot be empty");
      }

      const isCurrentTag = () =>
        isMountedRef.current && activeTagRef.current === effectiveTag;

      if (isCurrentTag()) {
        setActionError(null);
      }

      try {
        return await action(effectiveTag, isCurrentTag);
      } catch (err: unknown) {
        if (isCurrentTag()) {
          setActionError(getErrorMessage(err));
        }
        throw err;
      }
    },
    [],
  );

  const saveVariant = useCallback(
    (
      variantId: string,
      config: TagThumbnailConfig,
      targetTag?: string,
    ): Promise<ThumbnailVariant> =>
      runVariantAction(targetTag, async (effectiveTag, isCurrentTag) => {
        const cleanId = variantId.trim();
        const wasEmpty = isCurrentTag() && variantsRef.current.length === 0;
        const saved = parseRequiredVariant(
          await SaveTagThumbnailVariant(
            effectiveTag,
            cleanId,
            backend.TagThumbnailConfig.createFrom(config),
          ),
        );

        if (isCurrentTag()) {
          if (wasEmpty && cleanId === "") {
            const refreshed = parseThumbnailVariants(
              await ListTagThumbnailVariants(effectiveTag),
            );
            if (isCurrentTag()) {
              setVariants(refreshed.length > 0 ? refreshed : [saved]);
            }
          } else {
            setVariants((prev) => upsertVariant(prev, saved));
          }
          if (cleanId === "") {
            setActiveVariantId(saved.id);
          }
        }

        return saved;
      }),
    [runVariantAction],
  );

  const createVariant = useCallback(
    (config: TagThumbnailConfig): Promise<ThumbnailVariant> =>
      saveVariant("", config),
    [saveVariant],
  );

  const duplicateVariant = useCallback(
    (variantId: string): Promise<ThumbnailVariant> =>
      runVariantAction(undefined, async (effectiveTag, isCurrentTag) => {
        const dup = parseRequiredVariant(
          await DuplicateTagThumbnailVariant(effectiveTag, variantId.trim()),
        );
        if (isCurrentTag()) {
          setVariants((prev) => upsertVariant(prev, dup));
        }
        return dup;
      }),
    [runVariantAction],
  );

  const renameVariant = useCallback(
    (variantId: string, name: string): Promise<ThumbnailVariant> =>
      runVariantAction(undefined, async (effectiveTag, isCurrentTag) => {
        const updated = parseRequiredVariant(
          await RenameTagThumbnailVariant(
            effectiveTag,
            variantId.trim(),
            name.trim(),
          ),
        );
        if (isCurrentTag()) {
          setVariants((prev) => upsertVariant(prev, updated));
        }
        return updated;
      }),
    [runVariantAction],
  );

  const deleteVariant = useCallback(
    (variantId: string): Promise<void> =>
      runVariantAction(undefined, async (effectiveTag, isCurrentTag) => {
        const cleanId = variantId.trim();
        await DeleteTagThumbnailVariant(effectiveTag, cleanId);
        if (isCurrentTag()) {
          const remaining = variantsRef.current.filter((v) => v.id !== cleanId);
          setVariants(remaining);
          setActiveVariantId((prev) =>
            prev === cleanId ? (remaining[0]?.id ?? null) : prev,
          );
        }
      }),
    [runVariantAction],
  );

  const activateVariant = useCallback(
    (variantId: string): Promise<ThumbnailVariant> =>
      runVariantAction(undefined, async (effectiveTag, isCurrentTag) => {
        const active = parseRequiredVariant(
          await SetActiveTagThumbnailVariant(effectiveTag, variantId.trim()),
        );
        if (isCurrentTag()) {
          setVariants((prev) => upsertVariant(prev, active));
          setActiveVariantId(active.id);
        }
        return active;
      }),
    [runVariantAction],
  );

  const activeVariant = useMemo(() => {
    if (!activeVariantId) return variants[0] ?? null;
    return variants.find((v) => v.id === activeVariantId) ?? variants[0] ?? null;
  }, [variants, activeVariantId]);

  const error =
    actionError ?? (loadState.status === "error" ? loadState.message : null);

  return {
    variants,
    activeVariant,
    activeVariantId: activeVariant?.id ?? null,
    loadedTag,
    isLoading: loadState.status === "loading",
    error,
    loadState,
    reload,
    createVariant,
    saveVariant,
    duplicateVariant,
    renameVariant,
    deleteVariant,
    activateVariant,
  };
}
