import { useState } from "react";
import { apiRequest } from "../api";

const STAGE_STYLES = {
  http_middleware: "bg-slate-800 text-slate-300",
  guardrail: "bg-amber-500/15 text-amber-300",
  identifier: "bg-violet-500/15 text-violet-300",
  context_discovery: "bg-sky-500/15 text-sky-300",
  agent_execution: "bg-emerald-500/15 text-emerald-300",
  plan_synthesis: "bg-emerald-500/20 text-emerald-200",
  mcda_ranking: "bg-cyan-500/15 text-cyan-300",
  roadmap: "bg-indigo-500/15 text-indigo-300",
  output_validation: "bg-orange-500/15 text-orange-300",
  llm_fallback: "bg-amber-500/20 text-amber-200",
  rate_limit: "bg-rose-500/15 text-rose-300",
};

export default function MiddlewareInspector({ traces, onRefresh }) {
  const [stageFilter, setStageFilter] = useState("all");
  const [expandedId, setExpandedId] = useState(null);

  // Direct API request/response tester (from Phase 1 starter)
  const [prompt, setPrompt] = useState(
    "Ping: Confirm the API connection works in one short sentence."
  );
  const [loading, setLoading] = useState(false);
  const [exchange, setExchange] = useState(null);
  const [askError, setAskError] = useState(null);

  const filtered =
    stageFilter === "all"
      ? traces
      : traces.filter((t) => t.stage === stageFilter);

  const handleClear = async () => {
    await apiRequest("/api/traces", { method: "DELETE" });
    onRefresh?.();
  };

  const handleDirectAsk = async (e) => {
    e.preventDefault();
    if (!prompt.trim() || loading) return;
    setLoading(true);
    setAskError(null);
    try {
      const { data } = await apiRequest("/api/ask", {
        method: "POST",
        body: JSON.stringify({ prompt: prompt.trim() }),
      });
      setExchange(data);
      onRefresh?.();
    } catch (err) {
      setAskError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Middleware Trace Log */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">
              Middleware &amp; Multi-Agent Audit Trail ({filtered.length})
            </h2>
            <p className="text-xs text-slate-400">
              Live trace of HTTP correlation IDs, Guardrail checks, Gremlin Identifier local-vs-fallback routing, parallel agent calls, output validation, and MCDA ranking.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="all">All Stages</option>
              {Object.keys(STAGE_STYLES).map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-400 hover:text-rose-300"
            >
              Clear
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
            No middleware traces yet. Run a goal intake, create a Gremlin, or send a direct API ping below.
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((t) => {
              const isOpen = expandedId === t.id;
              return (
                <div
                  key={t.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                          STAGE_STYLES[t.stage] || "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {t.stage}
                      </span>
                      <span className="font-medium text-slate-200">{t.actor}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          t.status === "ok"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : t.status === "fallback" || t.status === "repaired"
                            ? "bg-amber-500/15 text-amber-300"
                            : "bg-rose-500/15 text-rose-300"
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 font-mono text-[11px] text-slate-400">
                      <span>req:{t.request_id}</span>
                      <span>{t.latency_ms} ms</span>
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : t.id)}
                        className="font-sans text-sky-400 hover:text-sky-300"
                      >
                        {isOpen ? "Hide" : "JSON"}
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <pre className="mt-2 max-h-56 overflow-auto rounded bg-slate-900 p-2.5 font-mono text-[11px] text-slate-300">
                      {JSON.stringify(t.details, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Direct API Ping Tester */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <h3 className="text-sm font-semibold text-white">
          Direct Gemini API Request / Response Check (<code className="text-emerald-300">POST /api/ask</code>)
        </h3>
        <form onSubmit={handleDirectAsk} className="mt-3 flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
          >
            {loading ? "Sending..." : "Send Raw Request"}
          </button>
        </form>

        {askError && (
          <div className="mt-3 rounded bg-rose-500/10 p-2.5 text-xs text-rose-300">
            {askError}
          </div>
        )}

        {exchange && (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <pre className="max-h-56 overflow-auto rounded-lg border border-sky-500/30 bg-slate-950 p-3 font-mono text-[11px] text-sky-200">
              {JSON.stringify(exchange.request_sent, null, 2)}
            </pre>
            <pre className="max-h-56 overflow-auto rounded-lg border border-emerald-500/30 bg-slate-950 p-3 font-mono text-[11px] text-emerald-200">
              {JSON.stringify(exchange.response_received, null, 2)}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
