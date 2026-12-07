import { useEffect, useState } from "react";
import {
  Activity,
  MessageSquarePlus,
  PanelLeft,
  PanelLeftClose,
  RefreshCw,
  Wrench,
} from "lucide-react";
import { apiRequest } from "./api";
import GoalPlanner from "./components/GoalPlanner";
import GremlinMaker from "./components/GremlinMaker";
import MiddlewareInspector from "./components/MiddlewareInspector";
import GremlinGuideCompanion from "./components/GremlinGuideCompanion";

export default function App() {
  const [activeTab, setActiveTab] = useState("planner");
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState(null);
  const [gremlins, setGremlins] = useState([]);
  const [traces, setTraces] = useState([]);
  const [sessions, setSessions] = useState([]);

  const [selectedSessionId, setSelectedSessionId] = useState(null);
  const [newChatCounter, setNewChatCounter] = useState(0);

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

  return (
    <div className="flex min-h-screen bg-[#FAF9F6] text-[#141413]">
      {/* Claude / Gemini Style Collapsible Left Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-[#E6E2D8] bg-[#F5F3EE] transition-transform duration-200 md:static md:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full md:hidden"
        }`}
      >
        {/* Sidebar Top Brand & Collapse */}
        <div className="flex items-center justify-between px-4 py-3.5">
          <button
            type="button"
            onClick={handleStartNewGoal}
            className="flex items-center gap-2 text-left"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#C96442] text-xs font-bold text-white">
              G
            </span>
            <span className="font-serif-display text-lg font-medium tracking-tight text-[#141413]">
              Gremlin
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-1.5 text-[#6E6B63] hover:bg-[#EAE6DC] hover:text-[#141413]"
            title="Close sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>

        {/* Primary Action: + New Goal */}
        <div className="px-3 pb-3" data-gremlin-guide="sidebar-new-goal">
          <button
            type="button"
            onClick={handleStartNewGoal}
            className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              activeTab === "planner" && !selectedSessionId
                ? "bg-[#EAE6DC] text-[#141413]"
                : "text-[#3D3C38] hover:bg-[#EAE6DC]/70 hover:text-[#141413]"
            }`}
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#C96442] text-white">
              <MessageSquarePlus className="h-3 w-3" />
            </span>
            New goal
          </button>
        </div>

        {/* Workspace Navigation */}
        <div className="space-y-0.5 px-3 pb-4">
          <button
            type="button"
            data-gremlin-guide="sidebar-maker"
            onClick={() => setActiveTab("maker")}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition ${
              activeTab === "maker"
                ? "bg-[#EAE6DC] font-semibold text-[#141413]"
                : "text-[#5C5A54] hover:bg-[#EAE6DC]/60 hover:text-[#141413]"
            }`}
          >
            <span className="inline-flex items-center gap-2.5">
              <Wrench className="h-3.5 w-3.5" />
              Gremlin Maker
            </span>
            <span className="font-mono text-[11px] text-[#7B7870]">{gremlins.length}</span>
          </button>

          <button
            type="button"
            data-gremlin-guide="sidebar-audit"
            onClick={() => setActiveTab("middleware")}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition ${
              activeTab === "middleware"
                ? "bg-[#EAE6DC] font-semibold text-[#141413]"
                : "text-[#5C5A54] hover:bg-[#EAE6DC]/60 hover:text-[#141413]"
            }`}
          >
            <span className="inline-flex items-center gap-2.5">
              <Activity className="h-3.5 w-3.5" />
              Audit &amp; API
            </span>
            <span className="font-mono text-[11px] text-[#7B7870]">{traces.length}</span>
          </button>
        </div>

        {/* Recents List */}
        <div className="flex-1 overflow-y-auto px-3" data-gremlin-guide="sidebar-recents">
          {sessions.length > 0 && (
            <div>
              <div className="px-3 pb-1.5 text-[11px] font-medium text-[#8C887F]">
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
                          ? "bg-[#EAE6DC] font-medium text-[#141413]"
                          : "text-[#5C5A54] hover:bg-[#EAE6DC]/60 hover:text-[#141413]"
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

        {/* Sidebar Footer: Status & Sync */}
        <div className="border-t border-[#E6E2D8] p-3" data-gremlin-guide="sidebar-status">
          <div className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-[11px]">
            {health ? (
              <div className="flex min-w-0 items-center gap-2">
                <span className="h-2 w-2 shrink-0 rounded-full bg-[#16A34A]" />
                <span className="truncate font-medium text-[#3D3C38]" title={health.default_model}>
                  {health.default_model}
                </span>
              </div>
            ) : (
              <div className="flex min-w-0 items-center gap-2 text-[#B91C1C]">
                <span className="h-2 w-2 shrink-0 rounded-full bg-[#DC2626]" />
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
              className="rounded-lg p-1 text-[#6E6B63] hover:bg-[#EAE6DC] hover:text-[#141413]"
              title="Sync"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Quiet Top Chrome Bar */}
        <header className="sticky top-0 z-30 flex h-12 items-center justify-between bg-[#FAF9F6]/90 px-4 backdrop-blur-sm">
          <div className="flex items-center gap-2.5">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="rounded-lg p-1.5 text-[#6E6B63] hover:bg-[#EFECE4] hover:text-[#141413]"
                title="Open sidebar"
              >
                <PanelLeft className="h-4 w-4" />
              </button>
            )}
            <span className="text-xs font-medium text-[#6E6B63]">
              {activeTab === "planner"
                ? selectedSessionId
                  ? "Goal Session"
                  : "New Goal"
                : activeTab === "maker"
                ? "Gremlin Maker & Library"
                : "Middleware & API Inspector"}
            </span>
          </div>

          {health?.fallback_providers?.length > 0 && (
            <span className="hidden rounded-full border border-[#E6E2D8] bg-[#F5F3EE] px-2.5 py-0.5 text-[11px] text-[#6E6B63] sm:inline-block">
              Fallback: {health.fallback_providers.join(" → ")}
            </span>
          )}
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
            <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
              <GremlinMaker
                gremlins={gremlins}
                onLibraryRefresh={loadGremlins}
                onTracesUpdated={loadTraces}
              />
            </div>
          )}

          {activeTab === "middleware" && (
            <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
              <MiddlewareInspector traces={traces} onRefresh={loadTraces} />
            </div>
          )}
        </main>
      </div>

      {/* Persistent Full-Time 3D Interactive Guide Companion */}
      <GremlinGuideCompanion activeTab={activeTab} />
    </div>
  );
}
