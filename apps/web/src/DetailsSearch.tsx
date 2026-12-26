import React, { useRef } from "react";
import { Search, X } from "lucide-react";
import { msg } from "./i18n.ts";

export function DetailsSearch({
  label,
  value,
  change,
  inputRef,
  maxLength,
}: {
  label: string;
  value: string;
  change: (text: string) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  maxLength?: number;
}) {
  const local = useRef<HTMLInputElement>(null);
  const input = inputRef ?? local;
  function clear() {
    change("");
    input.current?.focus();
  }
  return (
    <div className="details-search">
      <Search size={15} aria-hidden="true" />
      <input
        type="search"
        ref={input}
        maxLength={maxLength}
        autoComplete="off"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !value || event.nativeEvent.isComposing)
            return;
          event.preventDefault();
          event.stopPropagation();
          clear();
        }}
      />
      {value && (
        <button aria-label={msg("Clear search")} onClick={clear}>
          <X size={15} />
        </button>
      )}
    </div>
  );
}

// Show the match even when the original text is much longer than the card.
export function matchPreview(text: string, query: string) {
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return null;
  const start = Math.max(0, index - 16);
  const end = index + query.length;
  return (
    <>
      {start > 0 && "…"}
      {text.slice(start, index)}
      <mark>{text.slice(index, end)}</mark>
      {text.slice(end, end + 120)}
      {text.length > end + 120 && "…"}
    </>
  );
}
