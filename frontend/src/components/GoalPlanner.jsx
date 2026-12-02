import { useEffect, useState } from "react";
import { apiRequest } from "../api";

const SAMPLE_GOALS = [
  "I want to learn Python, build a portfolio, and become internship-ready within three months.",
  "Launch a small online shop on a limited budget.",
  "Switch to a data career within a year while working full-time.",
];

const CRITERIA_LABELS = {
  expected_results: "Expected Results",
  time_fit: "Time Fit",
  cost_efficiency: "Cost Efficiency",
  feasibility: "Feasibility",
  resources_fit: "Resources Fit",
  risk_safety: "Risk Safety",
};

export default function GoalPlanner({ gremlins, onLibraryRefresh, onTracesUpdated }) {
  const [goalInput, setGoalInput] = useState(SAMPLE_GOALS[0]);
  const [sessions, setSessions] = useState([]);
  const [session, setSession] = useState(null);
  const [domainSummary, setDomainSummary] = useState("");
  const [coordinatorNote, setCoordinatorNote] = useState("");

  const [answers, setAnswers] = useState({});
  const [assumptions, setAssumptions] = useState([]);
  const [newAssumption, setNewAssumption] = useState("");
  const [team, setTeam] = useState([]);
  const [weights, setWeights] = useState(null);

  const [busyStep, setBusyStep] = useState(null); // intake | analyze | rank | roadmap
  const [error, setError] = useState(null);
  const [expandedAgent, setExpandedAgent] = useState(null);

  const loadSessions = async () => {
    try {
      const { data } = await apiRequest("/api/sessions");
      setSessions(data.sessions || []);
    } catch {
      // ignore initial list errors
    }
  };

  useEffect(() => {
    loadSessions();
  }, []);

  const syncFromSession = (sess) => {
    setSession(sess);
    setAnswers(sess.context_answers || {});
    setAssumptions(sess.assumptions || []);
    setTeam(sess.team_selection?.members || []);
    setWeights(sess.mcda_weights || null);
  };

  const openSession = async (sessionId) => {
    try {
      setError(null);
      const { data } = await apiRequest(`/api/sessions/${sessionId}`);
      syncFromSession(data.session);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleIntake = async (e) => {
    e.preventDefault();
    if (!goalInput.trim() || busyStep) return;
    setBusyStep("intake");
    setError(null);
    setCoordinatorNote("");
    try {
      const { data } = await apiRequest("/api/sessions/intake", {
        method: "POST",
        body: JSON.stringify({ goal_text: goalInput.trim() }),
      });
      syncFromSession(data.session);
      setDomainSummary(data.domain_summary || "");
      loadSessions();
      onTracesUpdated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyStep(null);
    }
  };

  const saveSetup = async (updatedTeam = team, updatedAnswers = answers, updatedAssumptions = assumptions) => {
    if (!session) return null;
    const { data } = await apiRequest(`/api/sessions/${session.id}/setup`, {
      method: "PUT",
      body: JSON.stringify({
        context_answers: updatedAnswers,
        assumptions: updatedAssumptions,
        team: updatedTeam,
      }),
    });
    syncFromSession(data.session);
    onLibraryRefresh?.();
    onTracesUpdated?.();
    return data.session;
  };

  const handleRunAnalysis = async () => {
    if (!session || busyStep) return;
    setBusyStep("analyze");
    setError(null);
    try {
      await saveSetup();
      const { data } = await apiRequest(`/api/sessions/${session.id}/analyze`, {
        method: "POST",
      });
      syncFromSession(data.session);
      setCoordinatorNote(data.coordinator_note || "");
      onLibraryRefresh?.();
      onTracesUpdated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyStep(null);
    }
  };

  const handleRerank = async (nextWeights) => {
    setWeights(nextWeights);
    if (!session || !session.plans?.length) return;
    setBusyStep("rank");
    setError(null);
    try {
      const { data } = await apiRequest(`/api/sessions/${session.id}/rank`, {
        method: "POST",
        body: JSON.stringify(nextWeights),
      });
      syncFromSession(data.session);
      onTracesUpdated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyStep(null);
    }
  };

  const handleGenerateRoadmap = async (planId) => {
    if (!session || busyStep) return;
    setBusyStep("roadmap");
    setError(null);
    try {
      const { data } = await apiRequest(`/api/sessions/${session.id}/roadmap`, {
        method: "POST",
        body: JSON.stringify({ plan_id: planId }),
      });
      syncFromSession(data.session);
      onTracesUpdated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyStep(null);
    }
  };

  const handleToggleTask = async (taskId, nextDone) => {
    if (!session) return;
    try {
      const { data } = await apiRequest(
        `/api/sessions/${session.id}/roadmap/tasks/${taskId}`,
        {
          method: "PATCH",
          body: JSON.stringify({ done: nextDone }),
        }
      );
      syncFromSession(data.session);
    } catch (err) {
      setError(err.message);
    }
  };

  const toggleTeamMember = (idx) => {
    setTeam((prev) =>
      prev.map((m, i) => (i === idx ? { ...m, enabled: !m.enabled } : m))
    );
  };

  const toggleSaveGeneratedToLibrary = (idx) => {
    setTeam((prev) =>
      prev.map((m, i) =>
        i === idx ? { ...m, save_to_library: !m.save_to_library } : m
      )
    );
  };

  const addLibraryGremlinToTeam = (g) => {
    if (team.some((m) => m.gremlin_id === g.id || m.slug === g.slug)) {
      setTeam((prev) =>
        prev.map((m) =>
          m.gremlin_id === g.id || m.slug === g.slug
            ? { ...m, enabled: true }
            : m
        )
      );
      return;
    }
    setTeam((prev) => [
      ...prev,
      {
        gremlin_id: g.id,
        slug: g.slug,
        name: g.name,
        role: g.role,
        personality_traits: g.personality_traits || [],
        focus_criteria: g.focus_criteria || [],
        extra_instructions: g.extra_instructions || "",
        source: g.source || "user",
        enabled: true,
        save_to_library: false,
      },
    ]);
  };

  const activeCount = team.filter((m) => m.enabled).length;
  const userLibraryGremlins = (gremlins || []).filter((g) => g.source === "user");

  return (
    <div className="space-y-6">
      {/* Step 1: Goal Input */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">
              1. Enter Your Goal
            </h2>
            <p className="text-xs text-slate-400">
              Even a short, vague goal works — Main Gremlin asks targeted questions and the Gremlin Identifier assembles the specialist team.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_GOALS.map((g, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setGoalInput(g)}
                className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:border-emerald-500/50 hover:text-white"
              >
                Example {i + 1}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleIntake} className="flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={goalInput}
            onChange={(e) => setGoalInput(e.target.value)}
            placeholder="Describe what you want to achieve..."
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!!busyStep || goalInput.trim().length < 3}
            className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyStep === "intake" ? "Identifying Team..." : "Start Goal Setup"}
          </button>
        </form>

        {sessions.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3">
            <span className="text-xs font-medium text-slate-400">Recent sessions:</span>
            {sessions.slice(0, 5).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => openSession(s.id)}
                className={`max-w-xs truncate rounded-md border px-2.5 py-1 text-xs transition ${
                  session?.id === s.id
                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                    : "border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                }`}
                title={s.goal_text}
              >
                {s.goal_text}
              </button>
            ))}
          </div>
        )}
      </section>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* Step 2: Context Discovery, Assumptions & Dynamic Gremlin Team */}
      {session && (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Context Questions & Assumptions */}
          <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">
                2. Context Discovery &amp; Assumptions
              </h2>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                Optional &bull; Skip any
              </span>
            </div>
            {domainSummary && (
              <p className="rounded-lg bg-slate-950/80 p-3 text-xs text-slate-300">
                {domainSummary}
              </p>
            )}

            {/* Quick-pick Questions */}
            <div className="space-y-3">
              {(session.context_questions || []).map((q) => (
                <div key={q.id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                  <div className="text-xs font-medium text-slate-200">{q.question}</div>
                  {q.why_it_matters && (
                    <div className="mt-0.5 text-[11px] text-slate-500">{q.why_it_matters}</div>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(q.quick_picks || []).map((pick) => {
                      const selected = answers[q.id] === pick;
                      return (
                        <button
                          key={pick}
                          type="button"
                          onClick={() =>
                            setAnswers((prev) => ({
                              ...prev,
                              [q.id]: selected ? "" : pick,
                            }))
                          }
                          className={`rounded-md border px-2.5 py-1 text-xs transition ${
                            selected
                              ? "border-emerald-500 bg-emerald-500/20 text-emerald-200"
                              : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600"
                          }`}
                        >
                          {pick}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    value={answers[q.id] || ""}
                    onChange={(e) =>
                      setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                    }
                    placeholder="Or type your own answer..."
                    className="mt-2 w-full rounded border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-600 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              ))}
            </div>

            {/* Inferred Needs */}
            {(session.inferred_needs || []).length > 0 && (
              <div>
                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-sky-300">
                  Inferred Needs
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {session.inferred_needs.map((need, idx) => (
                    <span
                      key={idx}
                      className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-xs text-sky-200"
                    >
                      {need}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Visible Assumptions */}
            <div>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-amber-300">
                Visible Assumptions (Editable)
              </h3>
              <ul className="space-y-1.5">
                {assumptions.map((item, idx) => (
                  <li
                    key={idx}
                    className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-300"
                  >
                    <span>{item}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setAssumptions((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-slate-500 hover:text-rose-400"
                      title="Remove assumption"
                    >
                      &times;
                    </button>
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex gap-2">
                <input
                  type="text"
                  value={newAssumption}
                  onChange={(e) => setNewAssumption(e.target.value)}
                  placeholder="Add or correct an assumption..."
                  className="flex-1 rounded border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newAssumption.trim()) return;
                    setAssumptions((prev) => [...prev, newAssumption.trim()]);
                    setNewAssumption("");
                  }}
                  className="rounded border border-slate-700 bg-slate-800 px-3 py-1 text-xs text-slate-200 hover:bg-slate-700"
                >
                  Add
                </button>
              </div>
            </div>
          </div>

          {/* Dynamic Gremlin Team Review */}
          <div className="flex flex-col justify-between space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-6">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-white">
                    3. Dynamic Gremlin Team
                  </h2>
                  <p className="text-xs text-slate-400">
                    Selected by{" "}
                    <span className="font-mono text-emerald-300">
                      {session.team_selection?.identifier_source === "local_ollama"
                        ? "Local Ollama Identifier"
                        : "Gemini Fallback Identifier"}
                    </span>
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    activeCount > 8
                      ? "bg-rose-500/20 text-rose-300"
                      : "bg-emerald-500/15 text-emerald-300"
                  }`}
                >
                  {activeCount} / 8 active
                </span>
              </div>

              {session.team_selection?.reasoning && (
                <p className="rounded-lg bg-slate-950/80 p-3 text-xs text-slate-300">
                  {session.team_selection.reasoning}
                </p>
              )}

              {(session.team_selection?.guardrail_notes || []).length > 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                  {session.team_selection.guardrail_notes.map((n, i) => (
                    <div key={i}>&bull; {n}</div>
                  ))}
                </div>
              )}

              <div className="space-y-2.5">
                {team.map((m, idx) => (
                  <div
                    key={`${m.slug}-${idx}`}
                    className={`rounded-lg border p-3 transition ${
                      m.enabled
                        ? "border-emerald-500/40 bg-slate-950/90"
                        : "border-slate-800 bg-slate-950/40 opacity-60"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-white">
                            {m.name}
                          </span>
                          <SourceBadge source={m.source} />
                        </div>
                        <p className="mt-1 text-xs text-slate-300">{m.role}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {(m.personality_traits || []).map((t) => (
                            <span
                              key={t}
                              className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300"
                            >
                              {t}
                            </span>
                          ))}
                          {(m.focus_criteria || []).map((c) => (
                            <span
                              key={c}
                              className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300"
                            >
                              focus: {c}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleTeamMember(idx)}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                            m.enabled
                              ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                              : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                          }`}
                        >
                          {m.enabled ? "Enabled" : "Disabled"}
                        </button>

                        {m.source === "system_generated" && !m.gremlin_id && (
                          <button
                            type="button"
                            onClick={() => toggleSaveGeneratedToLibrary(idx)}
                            className={`text-[11px] underline ${
                              m.save_to_library
                                ? "text-emerald-300"
                                : "text-slate-400 hover:text-slate-200"
                            }`}
                          >
                            {m.save_to_library ? "Will save to Library" : "+ Save to Library"}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {userLibraryGremlins.length > 0 && (
                <div className="border-t border-slate-800 pt-3">
                  <div className="mb-2 text-xs font-medium text-slate-400">
                    Add from Your Custom Gremlin Library:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {userLibraryGremlins.map((ug) => (
                      <button
                        key={ug.id}
                        type="button"
                        onClick={() => addLibraryGremlinToTeam(ug)}
                        className="rounded-md border border-violet-500/30 bg-violet-500/10 px-2.5 py-1 text-xs text-violet-200 hover:bg-violet-500/20"
                      >
                        + {ug.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-800 pt-4">
              <button
                type="button"
                onClick={() => saveSetup()}
                disabled={!!busyStep}
                className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Save Team &amp; Context
              </button>
              <button
                type="button"
                onClick={handleRunAnalysis}
                disabled={!!busyStep || activeCount === 0}
                className="rounded-lg bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busyStep === "analyze"
                  ? `Running ${activeCount} Gremlins in Parallel...`
                  : `Run ${activeCount} Gremlins & Rank Plans`}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Step 3: Specialist Findings + MCDA Sliders + Ranked Plans */}
      {session && (session.plans || []).length > 0 && (
        <section className="space-y-6">
          {/* Specialist Findings Accordion */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <h2 className="mb-3 text-base font-semibold text-white">
              4. Individual Gremlin Findings ({session.agent_results.length} Agents)
            </h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {session.agent_results.map((res, idx) => {
                const isOpen = expandedAgent === res.slug;
                return (
                  <div
                    key={`${res.slug}-${idx}`}
                    className="rounded-lg border border-slate-800 bg-slate-950/75 p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-emerald-300">
                          {res.name}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {res.latency_ms} ms &bull;{" "}
                          {res.usage?.total_tokens ?? "?"} tokens
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedAgent(isOpen ? null : res.slug)
                        }
                        className="text-xs text-sky-400 hover:text-sky-300"
                      >
                        {isOpen ? "Less" : "Details"}
                      </button>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-200">
                      {res.analysis?.summary}
                    </p>

                    {isOpen && (
                      <div className="mt-3 space-y-2 border-t border-slate-800 pt-2.5 text-xs">
                        <div>
                          <span className="font-semibold text-slate-300">Findings:</span>
                          <ul className="mt-1 list-disc pl-4 text-slate-400">
                            {(res.analysis?.key_findings || []).map((f, i) => (
                              <li key={i}>{f}</li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <span className="font-semibold text-amber-300">Risks / Constraints:</span>
                          <ul className="mt-1 list-disc pl-4 text-slate-400">
                            {(res.analysis?.constraints_or_risks || []).map((r, i) => (
                              <li key={i}>{r}</li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <span className="font-semibold text-emerald-300">Recommendations:</span>
                          <ul className="mt-1 list-disc pl-4 text-slate-400">
                            {(res.analysis?.recommendations || []).map((rec, i) => (
                              <li key={i}>{rec}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* MCDA Weight Adjuster & TOPSIS Verification */}
          {weights && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-white">
                    5. MCDA Scoring Weights &amp; TOPSIS Verification
                  </h2>
                  <p className="text-xs text-slate-400">
                    {coordinatorNote || "Adjust the sliders to re-rank plans immediately."}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-medium ${
                      session.ranking_metadata?.top_choice_stable
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    {session.ranking_metadata?.top_choice_stable
                      ? "TOPSIS agrees with #1 rank"
                      : "TOPSIS differs on #1"}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                {Object.entries(CRITERIA_LABELS).map(([key, label]) => (
                  <div key={key} className="rounded-lg bg-slate-950/70 p-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300">{label}</span>
                      <span className="font-mono text-emerald-300">
                        {Math.round((weights[key] || 0) * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="0.6"
                      step="0.02"
                      value={weights[key] || 0}
                      onChange={(e) =>
                        handleRerank({
                          ...weights,
                          [key]: parseFloat(e.target.value),
                        })
                      }
                      className="mt-2 w-full accent-emerald-500"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Ranked Plan Cards */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {session.plans.map((plan) => (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-xl border p-5 ${
                  plan.rank === 1
                    ? "border-emerald-500/50 bg-slate-900/90 shadow-lg shadow-emerald-950/20"
                    : "border-slate-800 bg-slate-900/70"
                }`}
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
                      #{plan.rank} &bull; {plan.tier}
                    </span>
                    <span className="font-mono text-sm font-bold text-white">
                      {plan.mcda_score} / 100
                    </span>
                  </div>

                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-white">
                        {plan.title}
                      </h3>
                      {plan.is_non_obvious && (
                        <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
                          Creative Option
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-300">{plan.tagline}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded bg-slate-950 p-2">
                      <div className="text-slate-500">Duration</div>
                      <div className="font-medium text-slate-200">{plan.estimated_duration}</div>
                    </div>
                    <div className="rounded bg-slate-950 p-2">
                      <div className="text-slate-500">Cost</div>
                      <div className="font-medium text-slate-200">{plan.estimated_cost}</div>
                    </div>
                  </div>

                  <div className="text-xs text-slate-300">
                    <span className="font-semibold text-slate-200">Why this rank: </span>
                    {plan.rank_explanation}
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div>
                      <div className="font-semibold text-emerald-300">Pros</div>
                      <ul className="mt-1 list-disc pl-3.5 text-slate-400">
                        {(plan.pros || []).slice(0, 3).map((p, i) => (
                          <li key={i}>{p}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <div className="font-semibold text-amber-300">Trade-offs</div>
                      <ul className="mt-1 list-disc pl-3.5 text-slate-400">
                        {(plan.cons || []).slice(0, 3).map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="rounded-lg bg-slate-950/70 p-2.5 text-[11px] text-slate-400">
                    <span className="font-semibold text-slate-300">Agent input: </span>
                    {(plan.agent_citations || []).slice(0, 2).join(" • ")}
                    <div className="mt-1 font-mono text-[10px] text-slate-500">
                      TOPSIS closeness: {plan.topsis_score} (TOPSIS rank #{plan.topsis_rank})
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleGenerateRoadmap(plan.id)}
                  disabled={!!busyStep}
                  className={`mt-4 w-full rounded-lg px-4 py-2 text-xs font-semibold transition ${
                    session.selected_plan_id === plan.id
                      ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                      : "border border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                  }`}
                >
                  {busyStep === "roadmap"
                    ? "Building Roadmap..."
                    : session.selected_plan_id === plan.id
                    ? "Rebuild Roadmap"
                    : "Choose Plan & Build Roadmap"}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Step 4: Roadmap & Progress Tracker */}
      {session?.roadmap && (
        <section className="rounded-xl border border-emerald-500/30 bg-slate-900/80 p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-white">
                6. Roadmap: {session.roadmap.plan_title}
              </h2>
              <p className="mt-0.5 text-xs text-slate-300">
                {session.roadmap.overview}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-36 overflow-hidden rounded-full bg-slate-800 h-2.5">
                <div
                  className="h-full bg-emerald-400 transition-all"
                  style={{ width: `${session.roadmap_progress_pct || 0}%` }}
                />
              </div>
              <span className="font-mono text-xs font-semibold text-emerald-300">
                {session.roadmap_progress_pct || 0}% done
              </span>
            </div>
          </div>

          {(session.roadmap.milestones || []).length > 0 && (
            <div className="mb-4 flex flex-wrap gap-2">
              {session.roadmap.milestones.map((m, i) => (
                <span
                  key={i}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1 text-xs text-slate-200"
                >
                  Milestone {i + 1}: {m}
                </span>
              ))}
            </div>
          )}

          <div className="space-y-2.5">
            {(session.roadmap.tasks || []).map((task) => (
              <label
                key={task.id}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition ${
                  task.done
                    ? "border-emerald-500/30 bg-emerald-500/5 opacity-75"
                    : "border-slate-800 bg-slate-950/70 hover:border-slate-700"
                }`}
              >
                <input
                  type="checkbox"
                  checked={!!task.done}
                  onChange={(e) => handleToggleTask(task.id, e.target.checked)}
                  className="mt-1 rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`text-sm font-semibold ${
                        task.done ? "line-through text-slate-400" : "text-white"
                      }`}
                    >
                      [{task.id}] {task.title}
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                      {task.phase} &bull; {task.timeframe}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-300">{task.description}</p>
                  <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-slate-400">
                    {task.dependencies?.length > 0 && (
                      <span>Depends on: {task.dependencies.join(", ")}</span>
                    )}
                    {task.needed_resources?.length > 0 && (
                      <span>Resources: {task.needed_resources.join(", ")}</span>
                    )}
                    {task.expected_outcome && (
                      <span>Outcome: {task.expected_outcome}</span>
                    )}
                  </div>
                </div>
              </label>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function SourceBadge({ source }) {
  const styles = {
    default: "bg-slate-800 text-slate-300",
    system_generated: "bg-amber-500/15 text-amber-300",
    user: "bg-violet-500/15 text-violet-300",
  };
  const labels = {
    default: "Default",
    system_generated: "Auto-Created",
    user: "Custom",
  };
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${styles[source] || styles.default}`}>
      {labels[source] || source}
    </span>
  );
}
