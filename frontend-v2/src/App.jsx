import { useEffect, useRef, useState } from "react";
import {
  Activity,
  Check,
  Palette,
  PanelLeft,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Wrench,
} from "lucide-react";
import { apiRequest } from "./api";
import GoalPlanner from "./components/GoalPlanner";
import GremlinMaker from "./components/GremlinMaker";
import MiddlewareInspector from "./components/MiddlewareInspector";
import GremlinGuideCompanion from "./components/GremlinGuideCompanion";
import { getInitialTheme, THEME_STORAGE_KEY, UI_THEMES } from "./uiThemes";

export default function App() {
  const [activeTab, setActiveTab] = useState("planner");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [themeId, setThemeId] = useState(getInitialTheme);
  const [themeOpen, setThemeOpen] = useState(false);

  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState(null);
  const [gremlins, setGremlins] = useState([]);
  const [traces, setTraces] = useState([]);
  const [sessions, setSessions] = useState([]);

  const [selectedSessionId, setSelectedSessionId] = useState(null);
  const [newChatCounter, setNewChatCounter] = useState(0);

  const themeMenuRef = useRef(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", themeId);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeId);
    } catch {
      // ignore storage errors
    }
  }, [themeId]);

  useEffect(() => {
    const onPointerDown = (e) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target)) {
        setThemeOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, []);

  const checkHealth = async () => {
    try {
      setHealthError(null);
      const { data } = await apiRequest("/api/health");
      setHealth(data);
    } catch (err) {
      setHealth(null);
      setHealthError(err.message);
    }
  };

  const loadGremlins = async () => {
    try {
      const { data } = await apiRequest("/api/gremlins");
      setGremlins(data.gremlins || []);
    } catch {
      // handled via health indicator
    }
  };

  const loadTraces = async () => {
    try {
      const { data } = await apiRequest("/api/traces?limit=80");
      setTraces(data.traces || []);
    } catch {
      // ignore
    }
  };

  const loadSessions = async () => {
    try {
      const { data } = await apiRequest("/api/sessions");
      setSessions(data.sessions || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    checkHealth();
    loadGremlins();
    loadTraces();
    loadSessions();
  }, []);

  const handleStartNewGoal = () => {
    setActiveTab("planner");
    setSelectedSessionId(null);
    setNewChatCounter((c) => c + 1);
  };

  const handleSelectSession = (sessionId) => {
    setActiveTab("planner");
    setSelectedSessionId(sessionId);
  };

  const currentTheme = UI_THEMES.find((t) => t.id === themeId) || UI_THEMES[0];

  return (
    <div className="flex min-h-screen bg-[var(--g-bg)] text-[var(--g-text)]">
      {/* Clean Collapsible Left Sidebar */}
      <aside
        style={{ backgroundColor: "var(--g-sidebar)" }}
        className={`fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-[var(--g-border)] transition-transform duration-200 md:static md:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full md:hidden"
        }`}
      >
        <div className="flex items-center justify-between px-4 py-3.5">
          <button
            type="button"
            onClick={handleStartNewGoal}
            className="flex items-center gap-2 text-left"
          >
            <span
              className="flex h-6 w-6 items-center justify-center rounded-lg"
              style={{
                backgroundColor: "var(--g-accent)",
                color: "var(--g-accent-fg)",
              }}
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
                <path d="M4.5 8.5L2 5l5.2 1.4A7.8 7.8 0 0 1 12 5c1.8 0 3.5.5 4.8 1.4L22 5l-2.5 3.5c.9 1.3 1.5 2.9 1.5 4.7 0 4.3-3.8 7.3-9 7.3s-9-3-9-7.3c0-1.8.6-3.4 1.5-4.7zm4.3 3.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zm6.4 0a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z" />
              </svg>
            </span>
            <span className="font-display text-base font-bold tracking-tight">
              Gremlin
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-1.5 text-[var(--g-text-muted)] hover:bg-[var(--g-surface-hover)] hover:text-[var(--g-text)]"
            title="Close sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>

        {/* New Goal */}
        <div className="px-3 pb-2" data-gremlin-guide="sidebar-new-goal">
          <button
            type="button"
            onClick={handleStartNewGoal}
            className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              activeTab === "planner" && !selectedSessionId
                ? "bg-[var(--g-surface)] text-[var(--g-text)] shadow-2xs"
                : "text-[var(--g-text-secondary)] hover:bg-[var(--g-surface-hover)] hover:text-[var(--g-text)]"
            }`}
          >
            <Plus className="h-4 w-4 text-[var(--g-accent)]" />
            New goal
          </button>
        </div>

        {/* Navigation */}
        <div className="space-y-0.5 px-3 pb-3">
          <button
            type="button"
            data-gremlin-guide="sidebar-maker"
            onClick={() => setActiveTab("maker")}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition ${
              activeTab === "maker"
                ? "bg-[var(--g-surface)] font-semibold text-[var(--g-text)] shadow-2xs"
                : "text-[var(--g-text-secondary)] hover:bg-[var(--g-surface-hover)] hover:text-[var(--g-text)]"
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <Wrench className="h-3.5 w-3.5" />
              Gremlin Maker
            </span>
            <span className="font-mono text-[11px] text-[var(--g-text-muted)]">
              {gremlins.length}
            </span>
          </button>

          <button
            type="button"
            data-gremlin-guide="sidebar-audit"
            onClick={() => setActiveTab("middleware")}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition ${
              activeTab === "middleware"
                ? "bg-[var(--g-surface)] font-semibold text-[var(--g-text)] shadow-2xs"
                : "text-[var(--g-text-secondary)] hover:bg-[var(--g-surface-hover)] hover:text-[var(--g-text)]"
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <Activity className="h-3.5 w-3.5" />
              Audit &amp; API
            </span>
            <span className="font-mono text-[11px] text-[var(--g-text-muted)]">
              {traces.length}
            </span>
          </button>
        </div>

        {/* Recents */}
        <div className="flex-1 overflow-y-auto px-3" data-gremlin-guide="sidebar-recents">
          {sessions.length > 0 && (
            <div>
              <div className="px-3 pb-1.5 text-[11px] font-medium text-[var(--g-text-muted)]">
                Recents
              </div>
              <div className="space-y-0.5">
                {sessions.map((s) => {
                  const isCurrent = activeTab === "planner" && selectedSessionId === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => handleSelectSession(s.id)}
                      className={`block w-full truncate rounded-lg px-3 py-1.5 text-left text-xs transition ${
                        isCurrent
                          ? "bg-[var(--g-surface)] font-semibold text-[var(--g-text)]"
                          : "text-[var(--g-text-secondary)] hover:bg-[var(--g-surface-hover)] hover:text-[var(--g-text)]"
                      }`}
                      title={s.goal_text}
                    >
                      {s.goal_text}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer Status */}
        <div className="border-t border-[var(--g-border)] p-3" data-gremlin-guide="sidebar-status">
          <div className="flex items-center justify-between gap-2 px-2 py-1 text-[11px]">
            {health ? (
              <div className="flex min-w-0 items-center gap-2">
                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                <span className="truncate font-mono text-[11px] text-[var(--g-text-secondary)]" title={health.default_model}>
                  {health.default_model}
                </span>
              </div>
            ) : (
              <div className="flex min-w-0 items-center gap-2 text-rose-500">
                <span className="h-2 w-2 shrink-0 rounded-full bg-rose-500" />
                <span className="truncate">{healthError || "Offline"}</span>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                checkHealth();
                loadGremlins();
                loadTraces();
                loadSessions();
              }}
              className="rounded-lg p-1 text-[var(--g-text-muted)] hover:bg-[var(--g-surface-hover)] hover:text-[var(--g-text)]"
              title="Sync"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Minimal Quiet Top Bar with Theme Switcher */}
        <header className="sticky top-0 z-30 flex h-12 items-center justify-between px-4">
          <div className="flex items-center gap-2.5">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="rounded-lg p-1.5 text-[var(--g-text-muted)] hover:bg-[var(--g-surface-2)] hover:text-[var(--g-text)]"
                title="Open sidebar"
              >
                <PanelLeft className="h-4 w-4" />
              </button>
            )}
            <span className="text-xs font-medium text-[var(--g-text-muted)]">
              {activeTab === "planner"
                ? selectedSessionId
                  ? "Goal Session"
                  : ""
                : activeTab === "maker"
                ? "Gremlin Maker"
                : "Audit & API"}
            </span>
          </div>

          {/* Subtle Theme Picker */}
          <div className="relative" ref={themeMenuRef} data-gremlin-guide="theme-switcher">
            <button
              type="button"
              onClick={() => setThemeOpen((v) => !v)}
              className="g-btn-secondary inline-flex items-center gap-2 !rounded-full px-3 py-1 text-xs font-medium"
              title="Change theme"
            >
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: currentTheme.swatches[1] }}
              />
              <Palette className="h-3.5 w-3.5 text-[var(--g-text-muted)] sm:hidden" />
              <span className="hidden sm:inline">{currentTheme.name}</span>
            </button>

            {themeOpen && (
              <div className="g-float-popover speech-pop absolute right-0 mt-2 w-52 p-1.5 z-50">
                {UI_THEMES.map((t) => {
                  const active = t.id === themeId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setThemeId(t.id);
                        setThemeOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition ${
                        active
                          ? "bg-[var(--g-accent-soft)] font-semibold text-[var(--g-text)]"
                          : "text-[var(--g-text-secondary)] hover:bg-[var(--g-surface-2)] hover:text-[var(--g-text)]"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="flex -space-x-1">
                          {t.swatches.slice(0, 2).map((hex, i) => (
                            <span
                              key={i}
                              className="h-3 w-3 rounded-full border border-black/15"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </span>
                        <span>{t.name}</span>
                      </span>
                      {active && <Check className="h-3.5 w-3.5 text-[var(--g-accent)]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </header>

        {/* Active View */}
        <main className="flex flex-1 flex-col">
          {activeTab === "planner" && (
            <GoalPlanner
              gremlins={gremlins}
              selectedSessionId={selectedSessionId}
              newChatCounter={newChatCounter}
              onSessionCreated={(id) => {
                setSelectedSessionId(id);
                loadSessions();
              }}
              onLibraryRefresh={loadGremlins}
              onTracesUpdated={loadTraces}
            />
          )}

          {activeTab === "maker" && (
            <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6">
              <GremlinMaker
                gremlins={gremlins}
                onLibraryRefresh={loadGremlins}
                onTracesUpdated={loadTraces}
              />
            </div>
          )}

          {activeTab === "middleware" && (
            <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6">
              <MiddlewareInspector traces={traces} onRefresh={loadTraces} />
            </div>
          )}
        </main>
      </div>

      {/* Only the 3D Guide Gremlin is active persistently at startup */}
      <GremlinGuideCompanion activeTab={activeTab} />
    </div>
  );
}
