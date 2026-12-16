import { useState } from "react";
import { Activity, RefreshCw, Send, Trash2 } from "lucide-react";
import { apiRequest } from "../api";

const STAGE_STYLES = {
  http_middleware: "bg-[#F3F1EB] text-[#3D3C38] border-[#E2DDD2]",
  guardrail: "bg-[#FBF2EE] text-[#9A4227] border-[#EED3C8]",
  identifier: "bg-[#F3F1EB] text-[#141413] border-[#D4CFC3]",
  context_discovery: "bg-[#F3F1EB] text-[#3D3C38] border-[#E2DDD2]",
  location_grounding: "bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]",
  agent_execution: "bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]",
  plan_synthesis: "bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]",
  mcda_ranking: "bg-[#F3F1EB] text-[#3D3C38] border-[#E2DDD2]",
  roadmap: "bg-[#F3F1EB] text-[#141413] border-[#E2DDD2]",
  output_validation: "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]",
  llm_fallback: "bg-[#FBF2EE] text-[#9A4227] border-[#EED3C8]",
  rate_limit: "bg-[#FDF2F2] text-[#991B1B] border-[#E8C5C5]",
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
      <section data-gremlin-guide="inspector-traces" className="rounded-2xl border border-[#E6E2D8] bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Activity className="h-4 w-4 text-[#C96442]" />
            <div>
              <h2 className="font-serif-display text-lg font-medium text-[#141413]">
                Middleware &amp; Multi-Agent Audit Trail ({filtered.length})
              </h2>
              <p className="text-xs text-[#6E6B63]">
                Live trace of HTTP correlation IDs, Guardrail checks, Gremlin Identifier routing, parallel agent calls, and MCDA ranking.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="rounded-xl border border-[#E2DDD2] bg-[#FAF9F6] px-3 py-1.5 text-xs text-[#141413]"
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
              className="inline-flex items-center gap-1 rounded-xl border border-[#E2DDD2] bg-[#FAF9F6] px-3 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#F0ECE1]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1 rounded-xl border border-[#E2DDD2] bg-white px-3 py-1.5 text-xs text-[#6E6B63] hover:border-[#E8C5C5] hover:text-[#991B1B]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#DFDAD0] bg-[#FAF9F6] p-8 text-center text-xs text-[#6E6B63]">
            No middleware traces yet. Run a goal intake, create a Gremlin, or send a direct API ping below.
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((t) => {
              const isOpen = expandedId === t.id;
              return (
                <div
                  key={t.id}
                  className="rounded-xl border border-[#ECE8DF] bg-[#FAF9F6] px-3.5 py-2.5 text-xs transition hover:border-[#D4CFC3]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-md border px-2 py-0.5 font-mono text-[11px] ${
                          STAGE_STYLES[t.stage] || "border-[#E2DDD2] bg-[#F3F1EB] text-[#3D3C38]"
                        }`}
                      >
                        {t.stage}
                      </span>
                      <span className="font-semibold text-[#141413]">{t.actor}</span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          t.status === "ok"
                            ? "bg-[#F0FDF4] text-[#166534]"
                            : t.status === "fallback" || t.status === "repaired"
                            ? "bg-[#FBF2EE] text-[#9A4227]"
                            : "bg-[#FDF2F2] text-[#991B1B]"
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 font-mono text-[11px] text-[#6E6B63]">
                      <span>req:{t.request_id}</span>
                      <span>{t.latency_ms} ms</span>
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : t.id)}
                        className="font-sans font-semibold text-[#141413] hover:underline"
                      >
                        {isOpen ? "Hide" : "JSON"}
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <pre className="mt-2 max-h-56 overflow-auto rounded-lg border border-[#ECE8DF] bg-white p-3 font-mono text-[11px] text-[#141413]">
                      {JSON.stringify(t.details, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section data-gremlin-guide="inspector-ask" className="rounded-2xl border border-[#E6E2D8] bg-white p-5">
        <h3 className="text-sm font-semibold text-[#141413]">
          Direct Gemini API Check (<code className="text-[#C96442]">POST /api/ask</code>)
        </h3>
        <form onSubmit={handleDirectAsk} className="mt-3 flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            className="flex-1 rounded-xl border border-[#E2DDD2] bg-[#FAF9F6] px-3.5 py-2 text-xs text-[#141413] focus:border-[#141413] focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#141413] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2C2C2A] disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {loading ? "Sending..." : "Send Raw Request"}
          </button>
        </form>

        {askError && (
          <div className="mt-3 rounded-xl border border-[#E8C5C5] bg-[#FDF2F2] p-3 text-xs text-[#991B1B]">
            {askError}
          </div>
        )}

        {exchange && (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <pre className="max-h-56 overflow-auto rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] p-3 font-mono text-[11px] text-[#141413]">
              {JSON.stringify(exchange.request_sent, null, 2)}
            </pre>
            <pre className="max-h-56 overflow-auto rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3 font-mono text-[11px] text-[#166534]">
              {JSON.stringify(exchange.response_received, null, 2)}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
