export type StudioLayerId = "background" | "logo" | "badge" | "title";

export interface StudioPublishAction {
  readonly id: string;
  readonly label: string;
  readonly variant: "primary" | "secondary";
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly onClick: () => void | Promise<unknown>;
}

export interface ThumbnailPublishFooterProps {
  readonly actions: readonly StudioPublishAction[];
  readonly hint: string;
  readonly status?: {
    readonly type: "success" | "error";
    readonly message: string;
  } | null;
}
