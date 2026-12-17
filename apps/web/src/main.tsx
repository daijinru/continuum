import { msg, useLanguage, setLanguage } from "./i18n.ts";
import { useTheme } from "./theme.ts";
import { useFonts } from "./fonts.ts";
import { Permissions } from "./Permissions.tsx";
import { AppearanceSettings } from "./AppearanceSettings.tsx";
import { logPage, pageId } from "./conversation-log.ts";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ShieldCheck,
  PanelTop,
  BookOpen,
  Target,
  Inbox as Tray,
  Activity as Pulse,
  Settings as Gear,
  MessageCircle,
  Sun,
  Moon,
  PanelRight, PanelLeftClose,
  Menu,
} from "lucide-react";
import { AppCtx } from "./lib.tsx";
import { Monitor, WorkStatusLink } from "./Monitor.tsx";
import { DevUpdateNotice } from "./DevUpdateNotice.tsx";
import { Today } from "./Feed.tsx";
import { MemoryManagerPage } from "./ChatMemory.tsx";
import { MainBotButton } from "./MainBot.tsx";
import { DetailsState } from "./ChatDetails.tsx";
import { GroupChat } from "./GroupChat.tsx";
import { BotNavigation, BotChat } from "./Bots.tsx";
import { Conversation } from "./Conversation.tsx";
import { Goal, Goals } from "./Goals.tsx";
import { Activity, Inbox, Run, Settings } from "./Inspect.tsx";
import "./style.css";
import "./bots.css";
import "./details.css";
const routes = [
  ["chat", "Main chat", MessageCircle],
  ["inbox", "Inbox", Tray],
  ["goals", "My assignments", Target],
  ["today", "Today", PanelTop],
  ["activity", "Activity", Pulse],
  ["monitor", "Run monitor", Pulse],
  ["permissions", "Permissions", ShieldCheck],
  ["settings", "Settings", Gear],
  ["memory", "Memory manager", BookOpen],
] as const;
function App() {
  const language = useLanguage();
  const switchLabel = language === "en" ? "Switch to Simplified Chinese" : "切换到英文";
  const [route, setRoute] = useState(location.hash.slice(1) || "chat"),
    [revision, setRev] = useState(0),
    [notice, setNotice] = useState(""),
    [live, setLive] = useState(false),
    [details, showDetails]=useState(false),
    [menu, setMenu] = useState(false);
  const { preference, dark, chooseTheme } = useTheme();
  const fontSettings = useFonts();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  useEffect(() => {
    const change = () => {
      showDetails(false);
      setRoute(location.hash.slice(1) || "chat");
      setMenu(false);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const es = new EventSource(
      "/api/v1/stream?cursor=" +
        Number(sessionStorage.getItem("continuum-seq") || 0) + "&page=" + pageId,
    );
    es.onopen = () => {
      logPage("connected");
      setLive(true);
      setRev((v) => v + 1);
    };
    es.onerror = () => {
      logPage("disconnected");
      setLive(false);
      window.dispatchEvent(new Event("conversation-disconnected"));
    };
    es.addEventListener("conversation", e => {
      logPage("notice", { version: Number(e.data) });
      window.dispatchEvent(new CustomEvent("conversation-changed", { detail: Number(e.data) }));
    });
    es.addEventListener("change", (e) => {
      sessionStorage.setItem("continuum-seq", e.lastEventId);
      clearTimeout(timer);
      timer = setTimeout(() => setRev((x) => x + 1), 80);
    });
    return () => {
      clearTimeout(timer);
      es.close();
    };
  }, []);
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => setNotice(""), 5000);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  const [page, id, conversationId] = route.split("/"),
    section = page === "goal" ? "goals" : page === "run" ? "activity" : page;
  const label = page==="groups" ? msg("Group chat") : page==="bots" ? "Bots" : msg(routes.find((r) => r[0] === section)?.[1] || "Local workspace");
  return (
    <AppCtx.Provider
      value={{
        revision,
        update: () => setRev((v) => v + 1),
        notice: setNotice,
        chat: (s) => {
          location.hash = s.goalId ? "chat/" + s.goalId : "chat";
        },
      }}
    >
      <div className="shell">
        <aside id="navigation" className={menu ? "open" : ""}>
          <a className="brand" href="#chat">
            <img src="/favicon.png" width="30" height="30" alt="" />
            Continuum
          </a>
          <BotNavigation current={page==="bots"||page==="groups"?id:undefined} main={page==="chat"} />
          <div className="aside-bottom">
          <nav>
            {routes
              .filter(([key]) => key === "inbox" || key === "goals")
              .map(([key, title, Icon]) => (
                <a
                  className={section === key ? "active" : ""}
                  aria-current={section === key ? "page" : undefined}
                  href={"#" + key}
                  key={key}
                >
                  <Icon size={18} />
                  {msg(title)}
                </a>
              ))}
          </nav>

            <details className="secondary-nav">
              <summary>{msg("More tools")}</summary>
              <nav>
                <a
                  href="#today"
                  aria-current={section === "today" ? "page" : undefined}
                >
                  <PanelTop size={16} />{msg("Today")}</a>
                <a
                  href="#activity"
                  aria-current={section === "activity" ? "page" : undefined}
                >
                  <Pulse size={16} />{msg("Activity")}</a>
              </nav>
            </details>
            <nav>
              <a href="#permissions" className={section==="permissions"?"active":""} aria-current={section==="permissions"?"page":undefined}>
                <ShieldCheck size={18} />{msg("Permissions")}</a>
              <a href="#memory" className={section === "memory" ? "active" : ""} aria-current={section === "memory" ? "page" : undefined}>
                <BookOpen size={18} />{msg("Memory manager")}</a>
              <a
                className={section === "settings" ? "active" : ""}
                href="#settings"
              >
                <Gear size={18} />{msg("Settings")}</a>
            </nav>
            <a className="connection" href="#monitor" aria-current={section === "monitor" ? "page" : undefined}>
              <span className={"light " + (live ? "on" : "")} />
              <span className="connection-copy">{msg("Run monitor")}<small>{live ? msg("Local service online") : msg("Connecting to local service")}</small>
              </span>
            </a>
          </div>
        </aside>
        {menu && (
          <button
            className="nav-scrim"
            onClick={() => setMenu(false)}
            aria-label={msg("Close navigation")}
          />
        )}
        <div className={"surface" + (page === "chat" || page === "bots" || page === "groups" ? " chat-surface" : page === "inbox" ? " inbox-surface" : "")}>
          <header className="topbar">
            <div>
              <button
                className="mobile"
                aria-label={msg("Toggle navigation")}
                aria-expanded={menu}
                aria-controls="navigation"
                onClick={() => setMenu(!menu)}
              >
                {menu ? <PanelLeftClose size={18} /> : <Menu size={18} />}
              </button>
              {page === "chat" ? <><h1>{label}</h1><MainBotButton /></> : <b>{label}</b>}
            </div>
            <div>
              {page === "chat" && (
                <>
                  <WorkStatusLink />
                  <a className="toolbar-link" href="#today" aria-label={msg("Daily briefing")} title={msg("Daily briefing")}>
                    <PanelTop size={15} /> <span className="brief-label">{msg("Daily briefing")}</span>
                  </a>
                </>
              )}
              {["chat","bots","groups"].includes(page)&&
                <button className="details-toggle" aria-expanded={details} title={msg("Conversation details")}
                  aria-label={msg("Conversation details")} onClick={()=>showDetails(!details)}><PanelRight size={17}/></button>}
              <button
                type="button"
                aria-label={switchLabel}
                title={switchLabel}
                onClick={() => setLanguage(language === "en" ? "zh-CN" : "en")}
              >
                <span className="language-glyph" aria-hidden="true">
                  {language === "en" ? "EN" : "中"}
                </span>
              </button>
              <button
                aria-label={msg("Toggle light and dark theme")}
                title={msg("Toggle light and dark theme")}
                onClick={() => chooseTheme(dark ? "light" : "dark")}
              >
                {dark ? <Sun size={17} /> : <Moon size={17} />}
              </button>
            </div>
          </header>
          {import.meta.env.MODE === "desktop-dev" && <DevUpdateNotice />}
          <DetailsState.Provider value={details?showDetails:null}>
          <main key={page}>
            {page === "chat" ? (
              <Conversation focus={id} live={live} />
            ) : page === "groups" && id ? (
              <GroupChat key={route} id={id} threadId={conversationId}/>
            ) : page === "bots" && id ? (
              <BotChat key={route} id={id} conversationId={conversationId}/>
            ) : page === "today" ? (
              <Today />
            ) : page === "goals" ? (
              <Goals />
            ) : page === "goal" ? (
              <Goal key={id} id={id} />
            ) : page === "inbox" ? (
              <Inbox id={id} />
            ) : page === "activity" ? (
              <Activity />
            ) : page === "monitor" ? (
              <Monitor />
            ) : page === "run" ? (
              <Run id={id} />
            ) : page === "permissions" ? (
              <Permissions />
            ) : page === "memory" ? (
              <MemoryManagerPage />
            ) : page === "settings" ? (
              <Settings connectorPage={id}>
                {!id && <AppearanceSettings theme={preference} chooseTheme={chooseTheme} {...fontSettings} />}
              </Settings>
            ) : (
              <a href="#today">{msg("Back to daily briefing")}</a>
            )}
          </main>
          </DetailsState.Provider>
        </div>
      </div>
      {notice && (
        <div role="status" className="toast">
          {notice}
        </div>
      )}
    </AppCtx.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
