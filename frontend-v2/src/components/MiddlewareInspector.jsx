import { useState } from "react";
import { Activity, RefreshCw, Send, Trash2 } from "lucide-react";
import { apiRequest } from "../api";

const STAGE_BADGE_MAP = {
  http_middleware: "g-panel-recessed text-[var(--g-text-secondary)]",
  guardrail: "g-badge-warn",
  identifier: "g-badge-accent",
  context_discovery: "g-panel-recessed text-[var(--g-text-secondary)]",
  agent_execution: "g-badge-ok",
  plan_synthesis: "g-badge-ok",
  mcda_ranking: "g-badge-accent",
  roadmap: "g-badge-accent",
  output_validation: "g-badge-warn",
  llm_fallback: "g-badge-warn",
  rate_limit: "g-badge-err",
};

export default function MiddlewareInspector({ traces, onRefresh }) {
  const [stageFilter, setStageFilter] = useState("all");
  const [expandedId, setExpandedId] = useState(null);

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
      <section data-gremlin-guide="inspector-traces" className="g-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Activity className="h-4 w-4 text-[var(--g-accent)]" />
            <div>
              <h2 className="font-display text-lg font-bold">
                Telemetry &amp; Multi-Agent Audit Trail ({filtered.length})
              </h2>
              <p className="text-xs text-[var(--g-text-muted)]">
                Live trace of HTTP correlation IDs, Guardrail checks, Gremlin routing, parallel agent calls, and MCDA ranking.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="g-input px-3 py-1.5 text-xs font-medium"
            >
              <option value="all">All Stages</option>
              {Object.keys(STAGE_BADGE_MAP).map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onRefresh}
              className="g-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="g-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold hover:!border-rose-500 hover:!text-rose-500"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="g-panel-recessed border-dashed p-8 text-center text-xs text-[var(--g-text-muted)]">
            No telemetry traces yet. Dispatch a mission, forge a Gremlin, or send a direct API ping below.
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((t) => {
              const isOpen = expandedId === t.id;
              return (
                <div
                  key={t.id}
                  className="g-panel-recessed px-3.5 py-2.5 text-xs transition hover:border-[var(--g-accent)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                          STAGE_BADGE_MAP[t.stage] || "g-panel-recessed"
                        }`}
                      >
                        {t.stage}
                      </span>
                      <span className="font-bold">{t.actor}</span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          t.status === "ok"
                            ? "g-badge-ok"
                            : t.status === "fallback" || t.status === "repaired"
                            ? "g-badge-warn"
                            : "g-badge-err"
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 font-mono text-[11px] text-[var(--g-text-muted)]">
                      <span>req:{t.request_id}</span>
                      <span>{t.latency_ms} ms</span>
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : t.id)}
                        className="font-sans font-bold text-[var(--g-accent)] hover:underline"
                      >
                        {isOpen ? "Hide" : "JSON"}
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <pre className="mt-2 max-h-56 overflow-auto rounded-lg border border-[var(--g-border)] bg-[var(--g-surface)] p-3 font-mono text-[11px] text-[var(--g-text)]">
                      {JSON.stringify(t.details, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section data-gremlin-guide="inspector-ask" className="g-card p-5">
        <h3 className="font-display text-sm font-bold">
          Direct Engine Ping (<code className="text-[var(--g-accent)]">POST /api/ask</code>)
        </h3>
        <form onSubmit={handleDirectAsk} className="mt-3 flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            className="g-input flex-1 px-3.5 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={loading}
            className="g-btn-cta inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {loading ? "Sending..." : "Send Raw Request"}
          </button>
        </form>

        {askError && (
          <div className="g-badge-err mt-3 rounded-xl p-3 text-xs">
            {askError}
          </div>
        )}

        {exchange && (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <pre className="g-panel-recessed max-h-56 overflow-auto p-3 font-mono text-[11px] text-[var(--g-text)]">
              {JSON.stringify(exchange.request_sent, null, 2)}
            </pre>
            <pre className="g-badge-ok max-h-56 overflow-auto rounded-xl p-3 font-mono text-[11px]">
              {JSON.stringify(exchange.response_received, null, 2)}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
