import { Tooltip } from "../ui/Tooltip";

interface ContentTypeToggleProps {
  readonly selectedContentType: "" | "vod" | "clip";
  readonly autoResolvedType: "vod" | "clip";
  readonly onChange: (type: "" | "vod" | "clip") => void;
}

export function ContentTypeToggle({
  selectedContentType,
  autoResolvedType,
  onChange,
}: ContentTypeToggleProps) {
  const autoLabel = autoResolvedType === "clip" ? "Clip" : "VOD";
  const options: ReadonlyArray<{
    readonly value: "" | "vod" | "clip";
    readonly label: string;
    readonly padding: string;
    readonly tooltip?: string;
  }> = [
    {
      value: "",
      label: `Auto (${autoLabel})`,
      padding: "px-2.5",
      tooltip: `Automatically detected as ${autoLabel}`,
    },
    { value: "vod", label: "VOD", padding: "px-3" },
    { value: "clip", label: "Clip", padding: "px-3" },
  ];

  return (
    <div className="flex flex-col gap-1.5 shrink-0">
      <span className="text-xs font-medium text-text-secondary">Type</span>
      <div
        role="group"
        aria-label="Content type"
        className="flex items-center h-8 rounded-[6px] border border-border-subtle bg-elevated p-0.5 gap-0.5"
      >
        {options.map((opt) => {
          const selected = selectedContentType === opt.value;
          const button = (
            <button
              key={opt.value}
              type="button"
              aria-pressed={selected}
              className={`h-full ${opt.padding} text-xs font-medium rounded-[4px] border transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                selected
                  ? "bg-accent/15 text-accent border-accent/40"
                  : "bg-transparent border-transparent text-text-secondary hover:text-text-primary"
              }`}
              onClick={() => onChange(opt.value)}
            >
              {opt.label}
            </button>
          );
          return opt.tooltip ? (
            <Tooltip key={opt.value} label={opt.tooltip}>
              {button}
            </Tooltip>
          ) : (
            button
          );
        })}
      </div>
    </div>
  );
}
