import React from "react";
import { AlertCircle, ArrowLeft, Loader2, RotateCcw } from "lucide-react";

export interface StreamStatusProps {
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly onBackToLibrary: () => void;
}

export default function StreamStatus({
  error,
  onRetry,
  onBackToLibrary,
}: StreamStatusProps) {
  return (
    <div
      data-testid="stream-status"
      className="flex flex-1 flex-col items-center justify-center bg-base p-8 text-center"
    >
      {error ? (
        <div
          role="alert"
          className="w-full max-w-md overflow-hidden rounded-md border border-destructive/40 bg-elevated shadow-sm"
        >
          <div className="flex flex-col items-center gap-4 bg-destructive/10 p-6">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-destructive/30 bg-destructive/15 text-destructive">
              <AlertCircle size={24} aria-hidden="true" />
            </div>
            <div className="min-w-0 w-full space-y-1.5">
              <h3 className="break-words text-base font-semibold leading-tight text-text-primary">
                Unable to connect to stream server
              </h3>
              <p className="break-words text-xs leading-relaxed text-text-secondary">
                {error}
              </p>
            </div>
            <div className="mt-1 flex w-full flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onRetry}
                className="btn btn-primary"
              >
                <RotateCcw size={16} aria-hidden="true" />
                <span>Retry connection</span>
              </button>
              <button
                type="button"
                onClick={onBackToLibrary}
                className="btn btn-secondary"
              >
                <ArrowLeft size={16} aria-hidden="true" />
                <span>Back to library</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col items-center gap-3"
        >
          <Loader2
            size={24}
            aria-hidden="true"
            className="animate-spin text-accent motion-reduce:animate-none"
          />
          <p className="text-sm font-medium text-text-secondary">
            Connecting to video stream server...
          </p>
        </div>
      )}
    </div>
  );
}
