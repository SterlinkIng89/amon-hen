import React, { useState, useRef, useEffect } from "react";
import { X } from "lucide-react";
import { useRecentFieldValues } from "../../hooks/useRecentFieldValues";
import { iconSizes } from "./iconSizes";
import { Tooltip } from "./Tooltip";

interface Props {
  fieldKey: string;
  value: string;
  onChange: (val: string) => void;
  onBlur?: () => void;
  onEnter?: () => void;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
}

export default function FieldInput({
  fieldKey,
  value,
  onChange,
  onBlur,
  onEnter,
  className,
  placeholder,
  disabled,
}: Props) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const { getRecentValues, addRecentValue, removeRecentValue } =
    useRecentFieldValues();
  const suggestions = getRecentValues(fieldKey);

  // Close dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const filtered = suggestions.filter((s) =>
    s.toLowerCase().includes(value.toLowerCase()),
  );

  const handleSelect = (s: string) => {
    onChange(s);
    addRecentValue(fieldKey, s);
    setOpen(false);
  };

  const handleBlur = () => {
    onBlur?.();
  };

  return (
    <div className="relative flex-1" ref={containerRef}>
      <input
        type="text"
        className={className || "control w-full"}
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={handleBlur}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            if (value.trim()) {
              addRecentValue(fieldKey, value.trim());
            }
            setOpen(false);
            onEnter?.();
          }
        }}
        disabled={disabled}
      />
      {open && filtered.length > 0 && (
        <div className="absolute top-full left-0 right-0 mt-1 bg-elevated border border-border-subtle rounded-sm shadow-xl z-[100] max-h-48 overflow-y-auto">
          {filtered.map((s) => (
            <div
              key={s}
              className="group px-3 py-2 text-sm text-text-primary cursor-pointer hover:bg-card hover:text-accent border-b border-border-subtle last:border-b-0 flex items-center justify-between gap-2"
              onMouseDown={(e) => {
                e.preventDefault();
                handleSelect(s);
              }}
              onClick={() => handleSelect(s)}
            >
              <span className="truncate flex-1 min-w-0">{s}</span>
              <Tooltip label={`Remove "${s}" from suggestions`}>
                <button
                  type="button"
                  className="p-1 text-text-muted hover:text-destructive rounded-sm transition-colors duration-150 motion-reduce:transition-none opacity-60 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring bg-transparent border-none cursor-pointer flex items-center justify-center shrink-0 z-10"
                  aria-label={`Remove suggestion ${s}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    removeRecentValue(fieldKey, s);
                  }}
                >
                  <X size={iconSizes.action} aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
