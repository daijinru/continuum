import { msg, useLanguage, setLanguage } from "./i18n.ts";
import { BookmarkProvider } from "./MessageBookmarks.tsx";
import { useTheme } from "./theme.ts";
import { useFonts } from "./fonts.ts";
import { Permissions } from "./Permissions.tsx";
import { AppearanceSettings } from "./AppearanceSettings.tsx";
import { logPage, pageId } from "./conversation-log.ts";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Ellipsis,
  History,
  ShieldCheck,
  WifiOff,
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
import { BotCreator } from "./BotCreator.tsx";
import { BotNavigation, BotChat } from "./Bots.tsx";
import { Conversation } from "./Conversation.tsx";
import { Goal, Goals } from "./Goals.tsx";
import { Activity, Inbox, Run, Settings } from "./Inspect.tsx";
import "./style.css";
import "./bots.css";
import "./details.css";
const shortcuts = [
  ["inbox", "Inbox", Tray],
  ["goals", "My assignments", Target],
  ["settings", "Settings", Gear],
] as const;
const tools = [
  ["today", "Daily briefing", PanelTop],
  ["activity", "Activity", History],
  ["monitor", "Run monitor", Pulse],
  ["permissions", "Permissions", ShieldCheck],
  ["memory", "Memory manager", BookOpen],
] as const;
const routes = [["chat", "Main chat", MessageCircle], ...shortcuts, ...tools] as const;

function App() {
  const toolsMenu = useRef<HTMLDivElement>(null);
  const language = useLanguage();
  const switchLabel = language === "en" ? "Switch to Simplified Chinese" : "切换到英文";
  const [linkVisit, revisit] = useState(0);
  const [route, setRoute] = useState(location.hash.slice(1) || "chat"),
    [revision, setRev] = useState(0),
    [notice, setNotice] = useState(""),
    [live, setLive] = useState<boolean>(),
    [details, showDetails]=useState(false),
    [menu, setMenu] = useState(false);
  const { preference, dark, chooseTheme } = useTheme();
  const fontSettings = useFonts();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !toolsMenu.current?.matches(":popover-open") && !document.querySelector("dialog[open]")) setMenu(false);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  useEffect(() => {
    const change = () => {
      toolsMenu.current?.hidePopover();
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
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setRev((x) => x + 1), 80);
    };
    es.addEventListener("unread", refresh);
    es.addEventListener("change", (e) => {
      sessionStorage.setItem("continuum-seq", e.lastEventId);
      refresh();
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
  const label = page==="bot-creator" ? msg("Bot Creator") : page==="groups" ? msg("Group chat") : page==="bots" ? "Bots" : msg(routes.find((r) => r[0] === section)?.[1] || "Local workspace");
  const sidebarLink = ([key, title, Icon]: (typeof routes)[number]) => (
    <a
      key={key}
      href={"#" + key}
      aria-current={section === key ? "page" : undefined}
      onClick={() => {
        toolsMenu.current?.hidePopover();
        setMenu(false);
      }}
    >
      <Icon size={18} />
      <span>
        {msg(title)}
        {key === "monitor" && live && <small>{msg("Local service online")}</small>}
      </span>
    </a>
  );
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
      <div className="shell" onClick={event => {
        // A second click on the same message fragment fires no hashchange.
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const link = (event.target as Element).closest("a.message-source, a.quote-source");
        if (link && link.getAttribute("href") === location.hash) {
          event.preventDefault();
          revisit(value => value + 1);
        }
      }}>
        <aside id="navigation" className={menu ? "open" : ""}>
          <a className="brand" href="#chat">
            <img src="/favicon.png" width="30" height="30" alt="" />
            Continuum
          </a>
          <BotNavigation current={page==="bots"||page==="groups"?id:undefined} main={page==="chat"} creator={page==="bot-creator"} close={() => setMenu(false)} />
          <div className="aside-bottom">
            <nav>
              {shortcuts.map(sidebarLink)}
              <button
                type="button"
                className="more-tools"
                aria-label={msg("More tools")}
                title={msg("More tools")}
                popoverTarget="sidebar-tools"
              >
                <Ellipsis size={19} />
              </button>
              <div id="sidebar-tools" ref={toolsMenu} popover="auto">
                {tools.map(sidebarLink)}
              </div>
            </nav>
            {live === false && (
              <div className="service-status" role="status">
                <WifiOff size={15} />{msg("Connecting to local service")}
              </div>
            )}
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
          <DetailsState.Provider value={{ open: details, set: showDetails }}>
          <BotCreator active={page==="bot-creator"} />
          {page!=="bot-creator" && <main key={page}>
            {page === "chat" ? (
              <Conversation route={route} linkVisit={linkVisit} live={!!live} />
            ) : page === "groups" && id ? (
              <GroupChat key={route + ":" + linkVisit} id={id} threadId={conversationId}/>
            ) : page === "bots" && id ? (
              <BotChat key={route + ":" + linkVisit} id={id} conversationId={conversationId}/>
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
          </main>}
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
createRoot(document.getElementById("root")!).render(<BookmarkProvider><App /></BookmarkProvider>);
