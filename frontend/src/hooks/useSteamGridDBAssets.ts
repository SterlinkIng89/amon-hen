import { useState, useEffect, useCallback, useRef } from "react";
import { SgdbAsset, SgdbAssetKind } from "../types";
import { ListSteamGridDBAssets } from "../../wailsjs/go/backend/App";
import { backend } from "../../wailsjs/go/models";

const NO_KEY_ERROR_MESSAGE = "SteamGridDB API key is not configured";

export interface UseSteamGridDBAssetsResult {
  readonly assets: readonly SgdbAsset[];
  readonly loading: boolean;
  readonly error: "no-key" | "failed" | null;
  readonly hasMore: boolean;
  readonly loadMore: () => void;
}

function normalizeAppId(appId: string | null): string | null {
  if (!appId) return null;
  const trimmed = appId.trim();
  if (!trimmed || trimmed === "0" || trimmed === "NOT_FOUND") {
    return null;
  }
  return trimmed;
}

function mapSgdbError(err: unknown): "no-key" | "failed" {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes(NO_KEY_ERROR_MESSAGE) ? "no-key" : "failed";
}

export function useSteamGridDBAssets(
  appId: string | null,
  kind: SgdbAssetKind,
  filter: { nsfw: boolean; humor: boolean },
): UseSteamGridDBAssetsResult {
  const validAppId = normalizeAppId(appId);
  const { nsfw, humor } = filter;

  const [assets, setAssets] = useState<readonly SgdbAsset[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<"no-key" | "failed" | null>(null);
  const [hasMore, setHasMore] = useState(false);

  const pageRef = useRef(0);
  const requestIdRef = useRef(0);
  const loadingRef = useRef(false);
  const hasMoreRef = useRef(false);

  const fetchPage = useCallback(
    (targetAppId: string, page: number, append: boolean) => {
      const reqId = ++requestIdRef.current;
      loadingRef.current = true;
      setLoading(true);
      setError(null);

      if (!append) {
        pageRef.current = 0;
        hasMoreRef.current = false;
        setAssets([]);
        setHasMore(false);
      }

      const listFilter = backend.SGDBListFilter.createFrom({
        nsfw,
        humor,
        page,
      });

      ListSteamGridDBAssets(targetAppId, kind, listFilter)
        .then((res) => {
          if (reqId !== requestIdRef.current) return;
          const incoming = res.assets ?? [];
          const more = Boolean(res.hasMore);
          pageRef.current = res.page ?? page;
          hasMoreRef.current = more;
          setAssets((prev) => (append ? [...prev, ...incoming] : incoming));
          setHasMore(more);
        })
        .catch((err) => {
          if (reqId !== requestIdRef.current) return;
          if (!append) {
            hasMoreRef.current = false;
            setAssets([]);
            setHasMore(false);
          }
          setError(mapSgdbError(err));
        })
        .finally(() => {
          if (reqId !== requestIdRef.current) return;
          loadingRef.current = false;
          setLoading(false);
        });
    },
    [kind, nsfw, humor],
  );

  useEffect(() => {
    if (!validAppId) {
      requestIdRef.current += 1;
      pageRef.current = 0;
      loadingRef.current = false;
      hasMoreRef.current = false;
      setAssets([]);
      setLoading(false);
      setError(null);
      setHasMore(false);
      return;
    }

    fetchPage(validAppId, 0, false);

    return () => {
      requestIdRef.current += 1;
    };
  }, [validAppId, fetchPage]);

  const loadMore = useCallback(() => {
    if (!validAppId || loadingRef.current || !hasMoreRef.current) {
      return;
    }
    fetchPage(validAppId, pageRef.current + 1, true);
  }, [validAppId, fetchPage]);

  return {
    assets,
    loading,
    error,
    hasMore,
    loadMore,
  };
}
