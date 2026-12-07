import { useEffect, useState } from "react";
import { apiRequest } from "./api";
import GoalPlanner from "./components/GoalPlanner";
import GremlinMaker from "./components/GremlinMaker";
import MiddlewareInspector from "./components/MiddlewareInspector";

const TABS = [
  { id: "planner", label: "Goal Planner & Team" },
  { id: "maker", label: "Gremlin Maker & Library" },
  { id: "middleware", label: "Middleware & API Inspector" },
];

export default function App() {
  const [activeTab, setActiveTab] = useState("planner");
  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState(null);
  const [gremlins, setGremlins] = useState([]);
  const [traces, setTraces] = useState([]);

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

  useEffect(() => {
    checkHealth();
    loadGremlins();
    loadTraces();
  }, []);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {/* Top Bar */}
        <header className="mb-6 flex flex-col gap-4 border-b border-slate-800 pb-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 text-lg font-bold text-emerald-400 ring-1 ring-emerald-500/30">
                G
              </span>
              <h1 className="text-2xl font-bold tracking-tight text-white">
                Gremlin
              </h1>
              <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-slate-300">
                Multi-Agent Decision Support
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {health ? (
              health.demo_mode ? (
                <div className="flex items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs">
                  <span className="h-2 w-2 rounded-full bg-sky-400" />
                  <span className="font-medium text-sky-200">
                    Offline Demo Mode &bull; No API Keys Used
                  </span>
                </div>
              ) : !health.api_key_configured && !health.fallback_configured ? (
                <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs">
                  <span className="h-2 w-2 rounded-full bg-amber-400" />
                  <span className="font-medium text-amber-200">
                    Sample .env &bull; Add API keys in backend/.env
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  <span className="font-medium text-emerald-300">
                    {health.api_key_configured
                      ? `API OK • ${health.default_model}`
                      : `Fallback Ready • ${health.fallback_providers.join(" → ")}`}
                    {health.api_key_configured && health.fallback_providers?.length
                      ? ` (Fallback: ${health.fallback_providers.join(" → ")})`
                      : ""}
                  </span>
                </div>
              )
            ) : (
              <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300">
                <span className="h-2 w-2 rounded-full bg-rose-400" />
                <span>Backend Offline ({healthError || "checking..."})</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                checkHealth();
                loadGremlins();
                loadTraces();
              }}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Sync
            </button>
          </div>
        </header>

        {/* Navigation Tabs */}
        <nav className="mb-6 flex flex-wrap gap-2">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-4 py-2 text-xs font-semibold transition ${
                activeTab === tab.id
                  ? "bg-emerald-500 text-slate-950"
                  : "border border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700 hover:text-white"
              }`}
            >
              {tab.label}
              {tab.id === "maker" && ` (${gremlins.length})`}
              {tab.id === "middleware" && ` (${traces.length})`}
            </button>
          ))}
        </nav>

        {/* Active View */}
        {activeTab === "planner" && (
          <GoalPlanner
            gremlins={gremlins}
            onLibraryRefresh={loadGremlins}
            onTracesUpdated={loadTraces}
          />
        )}

        {activeTab === "maker" && (
          <GremlinMaker
            gremlins={gremlins}
            onLibraryRefresh={loadGremlins}
            onTracesUpdated={loadTraces}
          />
        )}

        {activeTab === "middleware" && (
          <MiddlewareInspector traces={traces} onRefresh={loadTraces} />
        )}
      </div>
    </div>
  );
}
