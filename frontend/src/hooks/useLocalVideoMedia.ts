import { useEffect, useState, type MutableRefObject } from "react";
import {
  enqueueDuration,
  enqueuePreview,
  enqueueThumb,
  getCachedDuration,
  getCachedPreview,
  getCachedThumb,
  getEditedVideoGeneration,
  setCachedDuration,
  setCachedPreview,
  setCachedThumb,
  subscribeEditedVideo,
} from "./useThumbnailQueue";
import {
  GetThumbnail,
  GetVideoDuration,
  GetVideoPreview,
} from "../../wailsjs/go/backend/App";

export interface LocalVideoMediaState {
  readonly thumb: string;
  readonly sprite: string;
  readonly thumbLoaded: boolean;
  readonly imgLoaded: boolean;
  readonly setImgLoaded: (loaded: boolean) => void;
  readonly localDuration: number | null;
}

export function useLocalVideoMedia(
  localPath: string,
  isLocal: boolean,
  inView: boolean,
  hovered: boolean,
  onThumbLoadedRef: MutableRefObject<((url: string) => void) | undefined>,
): LocalVideoMediaState {
  const [thumb, setThumb] = useState<string>(() =>
    isLocal ? getCachedThumb(localPath) || "" : "",
  );
  const [sprite, setSprite] = useState<string>(() =>
    isLocal ? getCachedPreview(localPath) || "" : "",
  );
  const [thumbLoaded, setThumbLoaded] = useState<boolean>(() =>
    isLocal ? Boolean(getCachedThumb(localPath)) : false,
  );
  const [imgLoaded, setImgLoaded] = useState<boolean>(() =>
    isLocal ? Boolean(getCachedThumb(localPath)) : false,
  );
  const [localDuration, setLocalDuration] = useState<number | null>(() =>
    isLocal ? (getCachedDuration(localPath) ?? null) : null,
  );
  const [editedGeneration, setEditedGeneration] = useState<number>(() =>
    isLocal && localPath ? getEditedVideoGeneration(localPath) : 0,
  );

  useEffect(() => {
    if (!isLocal || !localPath) return;

    setEditedGeneration(getEditedVideoGeneration(localPath));
    return subscribeEditedVideo(localPath, (nextGeneration) => {
      const cachedThumb = getCachedThumb(localPath) || "";
      setEditedGeneration(nextGeneration);
      setThumb(cachedThumb);
      setThumbLoaded(Boolean(cachedThumb));
      setImgLoaded(Boolean(cachedThumb));
      setSprite(getCachedPreview(localPath) || "");
      setLocalDuration(getCachedDuration(localPath) ?? null);
    });
  }, [isLocal, localPath]);

  useEffect(() => {
    if (!isLocal || !inView || !localPath) return;

    let cancelled = false;
    const generation = editedGeneration;
    const isStale = () =>
      cancelled || getEditedVideoGeneration(localPath) !== generation;

    if (!thumb && !thumbLoaded) {
      enqueueThumb(() => GetThumbnail(localPath))
        .then((d) => {
          if (isStale()) return;
          if (d) {
            setCachedThumb(localPath, d, generation);
            setThumb(d);
            onThumbLoadedRef.current?.(d);
          }
          setThumbLoaded(true);
        })
        .catch(() => {
          if (isStale()) return;
          setThumbLoaded(true);
        });
    }
    if (localDuration === null) {
      enqueueDuration(() => GetVideoDuration(localPath))
        .then((s) => {
          if (isStale()) return;
          if (s > 0) {
            setCachedDuration(localPath, s, generation);
            setLocalDuration(s);
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [
    inView,
    isLocal,
    localPath,
    thumb,
    thumbLoaded,
    localDuration,
    editedGeneration,
    onThumbLoadedRef,
  ]);

  useEffect(() => {
    if (!isLocal || !hovered || sprite || !localPath) return;

    let cancelled = false;
    const generation = editedGeneration;

    enqueuePreview(() => GetVideoPreview(localPath))
      .then((d) => {
        if (cancelled || getEditedVideoGeneration(localPath) !== generation) {
          return;
        }
        if (d) {
          setCachedPreview(localPath, d, generation);
          setSprite(d);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [isLocal, hovered, sprite, localPath, editedGeneration]);

  return {
    thumb,
    sprite,
    thumbLoaded,
    imgLoaded,
    setImgLoaded,
    localDuration,
  };
}
