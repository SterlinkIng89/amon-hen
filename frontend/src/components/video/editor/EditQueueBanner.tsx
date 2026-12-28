import { useEffect } from "react";
import type { backend } from "../../../../wailsjs/go/models";
import { cancelEdit, onBackgroundEditSaved, removeEdit, retryEdit, useEditQueue } from "../../../store/editSaveQueue";
import { extractFilename } from "../../../utils/editJobUtils";
import { useToast } from "../../ui/ToastContainer";
import { formatStageLabel } from "./EditSaveProgressDialog";

interface EditQueueBannerProps {
  readonly onSaved: (result: backend.EditResult) => void;
}

const action = "btn btn-ghost btn-sm h-7 px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function EditQueueBanner({ onSaved }: EditQueueBannerProps) {
  const jobs = useEditQueue();
  const { addToast } = useToast();
  useEffect(() => onBackgroundEditSaved(result => {
    onSaved(result);
    addToast("Saved " + extractFilename(result.path), "success");
  }), [onSaved, addToast]);

  if (!jobs.length) return null;
  return (
    <section aria-label="Background edits" className="shrink-0 max-h-32 overflow-y-auto custom-scrollbar border-b border-border-subtle bg-elevated text-xs">
      {jobs.map(job => {
        const name = extractFilename(job.request.path);
        return (
          <div key={job.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1">
            <span className="text-text-secondary">Background edit</span>
            <span title={job.request.path} className="min-w-0 max-w-md truncate font-medium text-text-primary">{name}</span>
            {job.status === "failed" ? (
              <>
                <span role="alert" className="min-w-0 flex-1 basis-48 break-words text-destructive">{job.message}</span>
                <button type="button" className={action} onClick={() => retryEdit(job.id)}>
                  {job.preciseRequired ? "Retry with Precise" : "Retry save"}
                </button>
                <button type="button" className={action} onClick={() => removeEdit(job.id)}>Dismiss</button>
              </>
            ) : (
              <>
                <span className="tabular-nums text-text-secondary">
                  {job.status === "waiting" ? "Queued" : formatStageLabel(job.stage)}
                  {job.status === "running" && job.stage === "render" && " - " + job.percent + "%"}
                </span>
                {job.status === "running" && job.stage === "render" && (
                  <div role="progressbar" aria-label={"Rendering " + name} aria-valuenow={job.percent}
                    className="h-1.5 min-w-12 max-w-xs flex-1 overflow-hidden rounded-sm bg-base">
                    <div className="h-full bg-accent" style={{ width: job.percent + "%" }} />
                  </div>
                )}
                {(job.status === "waiting" || job.cancellable) && (
                  <button type="button" className={action} aria-label={"Cancel edit for " + name}
                    onClick={() => void cancelEdit(job.id).catch(() => addToast("This edit could not be cancelled.", "warning"))}>
                    Cancel
                  </button>
                )}
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}
