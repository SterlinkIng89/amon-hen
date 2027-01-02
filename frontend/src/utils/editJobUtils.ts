export interface EditProgressPayload {
  readonly jobId: string;
  readonly path: string;
  readonly revision: string;
  readonly stage: string;
  readonly percent: number;
  readonly cancellable: boolean;
  readonly etaSeconds?: number;
}

export function isEditProgressPayload(
  value: unknown,
): value is EditProgressPayload {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.jobId === "string" &&
    typeof record.path === "string" &&
    typeof record.revision === "string" &&
    typeof record.stage === "string" &&
    typeof record.percent === "number" &&
    Number.isFinite(record.percent) &&
    typeof record.cancellable === "boolean" &&
    (record.etaSeconds === undefined ||
      (typeof record.etaSeconds === "number" &&
        Number.isFinite(record.etaSeconds)))
  );
}

export function isQueueBlockingPath(
  queue: readonly {
    readonly videoPath: string;
    readonly status: string;
    readonly resumable?: boolean;
  }[],
  targetPath: string,
): boolean {
  return queue.some(
    (item) =>
      item.videoPath === targetPath &&
      (item.status === "pending" ||
        item.status === "uploading" ||
        item.status === "processing" ||
        item.status === "interrupted" ||
        Boolean(item.resumable)),
  );
}

export function extractFilename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const segments = normalized.split("/");
  return segments[segments.length - 1] || filePath;
}
