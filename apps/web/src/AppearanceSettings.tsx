import React from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { customPrefix, fontOptions, fontRoles, type useFonts } from "./fonts.ts";
import { msg } from "./i18n.ts";
import type { ThemePreference } from "./theme.ts";

const themes = [
  ["system", "Follow system", Monitor],
  ["light", "Light mode", Sun],
  ["dark", "Dark mode", Moon],
] as const;
const labels = { interface: "Interface font", chat: "Chat font", code: "Code font" } as const;

export function AppearanceSettings({ theme, chooseTheme, fonts, chooseFont }: {
  theme: ThemePreference;
  chooseTheme: (theme: ThemePreference) => void;
} & ReturnType<typeof useFonts>) {
  return (
    <section className="panel pad appearance" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading">{msg("Appearance")}</h2>
      <div className="appearance-layout">
        <div className="appearance-controls">
          <fieldset className="theme-picker">
            <legend>{msg("Color theme")}</legend>
            <div>
              {themes.map(([value, label, Icon]) => (
                <label key={value}>
                  <input type="radio" name="color-theme" value={value} checked={theme === value}
                    onChange={() => chooseTheme(value)} />
                  <span><Icon size={15} aria-hidden="true" />{msg(label)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {fontRoles.map(role => {
            const value = fonts[role];
            const custom = value.startsWith(customPrefix);
            const id = "font-" + role;
            return (
              <div className="font-row" key={role}>
                <label htmlFor={id}>{msg(labels[role])}</label>
                <div>
                  <select id={id} value={custom ? customPrefix : value}
                    onChange={e => chooseFont(role, e.currentTarget.value)}>
                    {fontOptions(role).map(option =>
                      <option key={option.value} value={option.value}>{msg(option.label)}</option>
                    )}
                    <option value={customPrefix}>{msg("Other installed font…")}</option>
                  </select>
                  {custom && (
                    <input type="text" maxLength={100} aria-label={msg("Installed font name for {0}", msg(labels[role]))}
                      placeholder={msg("Installed font name")} value={value.slice(customPrefix.length)}
                      onChange={e => chooseFont(role, customPrefix + e.currentTarget.value)} />
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <figure className="font-preview">
          <figcaption>{msg("Font preview")}</figcaption>
          <strong>{msg("Release notes")}</strong>
          <p>{msg("The latest changes are ready for review.")}</p>
          <code>git log --oneline -3</code>
        </figure>
      </div>
    </section>
  );
}
