import React, { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { msg } from "./i18n.ts";

export function GitHubRepositoryPicker({ repositories, selected, onSelect, disabled }: {
  repositories: string[];
  selected: string;
  onSelect: (name: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  const listId = id + "-options";
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const open = query !== null && !disabled;
  const needle = query?.trim().toLowerCase();
  const matches = needle ? repositories.filter(name => name.toLowerCase().includes(needle)) : repositories;
  const optionId = (index: number) => listId + "-" + index;

  useEffect(() => {
    if (open && active >= 0) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [open, query, active]);

  function openList() {
    if (open) return;
    setQuery("");
    setActive(repositories.indexOf(selected));
  }
  function closeList() {
    setQuery(null);
    setActive(-1);
  }
  function choose(name: string) {
    onSelect(name);
    closeList();
    requestAnimationFrame(() => {
      if (document.activeElement === input.current) input.current?.select();
    });
  }

  return (
    <div className="repository-picker">
      <label id={id + "-label"} htmlFor={id}>{msg("Select a repository to watch")}</label>
      <div className="repository-input">
        <input ref={input} id={id} role="combobox" autoComplete="off" spellCheck={false}
          aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listId : undefined}
          aria-activedescendant={open && matches[active] ? optionId(active) : undefined}
          disabled={disabled} value={open ? query : selected}
          placeholder={msg("Search by owner or repository name")}
          onClick={openList} onFocus={openList} onBlur={closeList}
          onChange={event => {
            setQuery(event.target.value);
            setActive(0);
            onSelect("");
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && open) {
              event.preventDefault();
              closeList();
              return;
            }
            if (event.key === "Enter" && open) {
              event.preventDefault();
              if (matches[active]) choose(matches[active]);
              return;
            }
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            openList();
            const index = open ? active : repositories.indexOf(selected);
            const last = matches.length - 1;
            if (event.key === "ArrowDown") setActive(Math.min(index + 1, last));
            else setActive(index < 0 ? last : Math.max(0, index - 1));
          }}
        />
        <ChevronDown size={16} aria-hidden="true" />
      </div>
      {open && (
        <div className="repository-dropdown">
          <ul ref={list} id={listId} role="listbox" aria-labelledby={id + "-label"}>
            {matches.map((name, index) => (
              <li key={name} id={optionId(index)} role="option" aria-selected={index === active}
                onMouseDown={event => event.preventDefault()} onClick={() => choose(name)}>
                {name}
              </li>
            ))}
          </ul>
          {!matches.length && <p role="status">{msg("No matching repositories")}</p>}
        </div>
      )}
    </div>
  );
}
