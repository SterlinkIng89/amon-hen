import React, { useState, useRef, useEffect, useId } from "react";
import { Gamepad2 } from "lucide-react";
import { useRecentTags } from "../../hooks/useRecentTags";

interface Props {
  value: string;
  onChange: (val: string) => void;
  onEnter?: () => void;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
}

export default function TagInput({
  value,
  onChange,
  onEnter,
  className,
  placeholder,
  disabled,
}: Props) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const { suggestions } = useRecentTags();

  // Close dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const filtered = suggestions.filter((s) =>
    s.toLowerCase().includes(value.toLowerCase()),
  );

  const normalizedValue = value.trim().toLowerCase();
  const showDropdown = open && !disabled && filtered.length > 0;
  const clampedActiveIndex =
    activeIndex >= 0 && activeIndex < filtered.length ? activeIndex : -1;

  const handleSelect = (suggestion: string) => {
    onChange(suggestion);
    setOpen(false);
    setActiveIndex(-1);
  };

  return (
    <div className="relative flex-1 min-w-0" ref={containerRef}>
      <input
        type="text"
        role="combobox"
        aria-expanded={showDropdown}
        aria-autocomplete="list"
        aria-controls={showDropdown ? listboxId : undefined}
        aria-activedescendant={
          showDropdown && clampedActiveIndex >= 0
            ? `${listboxId}-option-${clampedActiveIndex}`
            : undefined
        }
        className={className || "control w-full text-xs"}
        placeholder={placeholder || "e.g. Hollow Knight"}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActiveIndex(-1);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            if (filtered.length > 0) {
              e.preventDefault();
              setOpen(true);
              setActiveIndex((prev) => (prev + 1) % filtered.length);
            }
            return;
          }
          if (e.key === "ArrowUp") {
            if (filtered.length > 0) {
              e.preventDefault();
              setOpen(true);
              setActiveIndex((prev) =>
                prev <= 0 ? filtered.length - 1 : prev - 1,
              );
            }
            return;
          }
          if (e.key === "Escape" && showDropdown) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            setActiveIndex(-1);
            return;
          }
          if (e.key === "Enter") {
            if (showDropdown && clampedActiveIndex >= 0) {
              e.preventDefault();
              handleSelect(filtered[clampedActiveIndex]);
              return;
            }
            setOpen(false);
            setActiveIndex(-1);
            onEnter?.();
          }
        }}
        disabled={disabled}
      />
      {showDropdown && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute top-full left-0 right-0 mt-1 p-1 bg-elevated border border-border-subtle rounded-md shadow-sm z-[100] max-h-48 overflow-y-auto custom-scrollbar list-none m-0"
        >
          {filtered.map((s, index) => {
            const isActive = index === clampedActiveIndex;
            const isSelected = normalizedValue !== "" && s.toLowerCase() === normalizedValue;

            return (
              <li
                key={s}
                id={`${listboxId}-option-${index}`}
                role="option"
                aria-selected={isActive || isSelected}
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded text-xs cursor-pointer transition-colors duration-150 motion-reduce:transition-none min-w-0 ${
                  isActive || isSelected
                    ? "bg-accent/15 text-text-primary font-medium"
                    : "text-text-secondary hover:bg-card hover:text-text-primary"
                }`}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelect(s);
                }}
              >
                <Gamepad2
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive || isSelected ? "text-accent" : "text-text-muted"
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">{s}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
