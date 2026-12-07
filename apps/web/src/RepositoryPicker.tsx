import React, { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { msg } from "./i18n.ts";

export function RepositoryPicker({ repositories, selected, onToggle, disabled, isGitLab }: {
  repositories: string[];
  isGitLab?: boolean;
  selected: string[];
  onToggle: (name: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  const listId = id + "-options";
  const picker = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const open = query !== null && !disabled;
  const needle = query?.trim().toLowerCase();
  const matches = needle ? repositories.filter(name => name.toLowerCase().includes(needle)) : repositories;
  const checked = new Set(selected);
  const optionId = (index: number) => listId + "-" + index;

  useEffect(() => {
    if (open && active >= 0) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [open, query, active]);
  useEffect(() => {
    if (!open) return;
    // Closing this in-flow list on pointer blur would move the Save button before its click.
    function outside(event: MouseEvent) {
      if (!picker.current?.contains(event.target as Node)) closeList();
    }
    document.addEventListener("click", outside);
    return () => document.removeEventListener("click", outside);
  }, [open]);

  function openList() {
    if (open) return;
    setQuery("");
    setActive(-1);
  }
  function closeList() {
    setQuery(null);
    setActive(-1);
  }
  const count = msg(isGitLab ? "Selected projects · {0}" : "{0} repositories selected", selected.length);
  const summary = selected.length === 1 ? selected[0] : selected.length ? count : "";
  return (
    <div className="repository-picker" ref={picker}>
      <div className="repository-picker-heading">
        <label id={id + "-label"} htmlFor={id}>{msg(isGitLab ? "Select projects to watch" : "Select a repository to watch")}</label>
        {open && <small aria-live="polite">{count}</small>}
      </div>
      <div className="repository-input">
        <input id={id} role="combobox" autoComplete="off" spellCheck={false}
          aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listId : undefined}
          aria-activedescendant={open && matches[active] ? optionId(active) : undefined}
          disabled={disabled} value={open ? query : summary}
          placeholder={msg(isGitLab ? "Search by project path" : "Search by owner or repository name")}
          onClick={openList} onFocus={openList}
          onChange={event => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Tab") {
              closeList();
              return;
            }
            if (event.key === "Escape" && open) {
              event.preventDefault();
              closeList();
              return;
            }
            if (event.key === "Enter" && open) {
              event.preventDefault();
              if (matches[active]) onToggle(matches[active]);
              return;
            }
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            openList();
            const index = open ? active : -1;
            const last = matches.length - 1;
            if (event.key === "ArrowDown") setActive(Math.min(index + 1, last));
            else setActive(index < 0 ? last : Math.max(0, index - 1));
          }}
        />
        <ChevronDown size={16} aria-hidden="true" />
      </div>
      {open && (
        <div className="repository-dropdown">
          <ul ref={list} id={listId} role="listbox" aria-multiselectable="true" aria-labelledby={id + "-label"}>
            {matches.map((name, index) => (
              <li key={name} id={optionId(index)} role="option" aria-selected={checked.has(name)} data-active={index === active}
                onMouseDown={event => event.preventDefault()} onClick={() => onToggle(name)}>
                <span className="repository-check" aria-hidden="true">{checked.has(name) && <Check size={13} />}</span>{name}
              </li>
            ))}
          </ul>
          {!matches.length && <p role="status">{msg(isGitLab ? "No matching projects" : "No matching repositories")}</p>}
        </div>
      )}
    </div>
  );
}
