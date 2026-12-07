import { useEffect, useState } from "react";
import { apiRequest } from "../api";

const SAMPLE_GOALS = [
  "Plan a vacation trip",
  "Learn coding",
  "I want to learn Python, build a portfolio, and become internship-ready within three months.",
  "Launch a small online shop on a limited budget.",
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

  const [busyStep, setBusyStep] = useState(null); // intake | questions | analyze | rank | roadmap
  const [askingGremlinSlug, setAskingGremlinSlug] = useState(null);
  const [followupNotice, setFollowupNotice] = useState(null);
  const [error, setError] = useState(null);
  const [expandedAgent, setExpandedAgent] = useState(null);
  const [expandedPlans, setExpandedPlans] = useState({});
  const [showAgentBreakdown, setShowAgentBreakdown] = useState(false);
  const [showWeightTuners, setShowWeightTuners] = useState(false);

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
      setExpandedPlans({});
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
    setFollowupNotice(null);
    setCoordinatorNote("");
    setExpandedPlans({});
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

  const handleFollowUpQuestions = async (targetSlugs = null) => {
    if (!session || busyStep) return;
    setBusyStep("questions");
    setAskingGremlinSlug(targetSlugs?.[0] || null);
    setError(null);
    setFollowupNotice(null);
    try {
      const { data } = await apiRequest(`/api/sessions/${session.id}/questions`, {
        method: "POST",
        body: JSON.stringify({
          context_answers: answers,
          assumptions,
          team,
          target_gremlin_slugs: targetSlugs,
        }),
      });
      syncFromSession(data.session);
      const added = data.new_questions || [];
      if (added.length > 0) {
        const askers = [...new Set(added.map((q) => q.asked_by_name))].join(", ");
        setFollowupNotice(
          `${askers} asked ${added.length} follow-up question${added.length > 1 ? "s" : ""} to sharpen the plan.`
        );
      } else {
        setFollowupNotice(
          data.session?.specificity_assessment?.readiness_summary ||
            "No further questions needed — the Gremlin team is ready to analyze."
        );
      }
      onLibraryRefresh?.();
      onTracesUpdated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyStep(null);
      setAskingGremlinSlug(null);
    }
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
  const assessment = session?.specificity_assessment || {};
  const specificityScore = assessment.specificity_score ?? 0;
  const isSpecificEnough = Boolean(assessment.is_specific_enough);
  const essentialQuestions = (session?.context_questions || []).filter(
    (q) => q.priority !== "helpful"
  );
  const answeredEssentialCount = essentialQuestions.filter((q) =>
    String(answers[q.id] || "").trim()
  ).length;
  const totalAnsweredCount = (session?.context_questions || []).filter((q) =>
    String(answers[q.id] || "").trim()
  ).length;

  return (
    <div className="space-y-6">
      {/* Step 1: Goal Input */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-white">
            1. Enter Your Goal
          </h2>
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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-white">
                2. Gremlin Back-Questioning &amp; Context
              </h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  isSpecificEnough
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-amber-500/15 text-amber-300"
                }`}
              >
                {isSpecificEnough ? "Ready for Analysis" : "Needs More Details"} &bull;{" "}
                {specificityScore}% specific
              </span>
            </div>

            {/* Goal Specificity & Missing Dimensions */}
            <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  Goal Clarity ({totalAnsweredCount}/{(session.context_questions || []).length} answered
                  {essentialQuestions.length > 0 &&
                    ` • ${answeredEssentialCount}/${essentialQuestions.length} essential`}
                  )
                </span>
                <span className="font-mono text-slate-300">
                  Round {assessment.current_round || 1}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all ${
                    isSpecificEnough ? "bg-emerald-400" : "bg-amber-400"
                  }`}
                  style={{ width: `${Math.max(8, Math.min(100, specificityScore))}%` }}
                />
              </div>
              {(assessment.readiness_summary || domainSummary) && (
                <p className="text-xs text-slate-300">
                  {assessment.readiness_summary || domainSummary}
                </p>
              )}
              {(assessment.missing_dimensions || []).length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] text-slate-500">Missing:</span>
                  {assessment.missing_dimensions.map((dim, idx) => (
                    <span
                      key={idx}
                      className="rounded bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-200 ring-1 ring-amber-500/25"
                    >
                      {dim}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {followupNotice && (
              <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
                {followupNotice}
              </div>
            )}

            {/* Gremlin-Attributed Quick-pick Questions */}
            <div className="space-y-3">
              {(session.context_questions || []).length === 0 ? (
                <div
                  className={`rounded-lg border p-3 text-xs ${
                    isSpecificEnough
                      ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-200"
                      : "border-amber-500/30 bg-amber-500/5 text-amber-200"
                  }`}
                >
                  {isSpecificEnough
                    ? "Goal details look complete — ready to run."
                    : "No questions generated for this session yet — click Ask Follow-ups below."}
                </div>
              ) : (
                (session.context_questions || []).map((q) => {
                  const hasAnswer = Boolean(String(answers[q.id] || "").trim());
                  const isEssential = q.priority !== "helpful";
                  return (
                    <div
                      key={q.id}
                      className={`rounded-lg border p-3 transition ${
                        hasAnswer
                          ? "border-emerald-500/35 bg-slate-950/70"
                          : isEssential
                          ? "border-amber-500/30 bg-slate-950/60"
                          : "border-slate-800 bg-slate-950/60"
                      }`}
                    >
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                            {q.asked_by_name || "Main Gremlin"} asks
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              isEssential
                                ? "bg-amber-500/15 text-amber-300"
                                : "bg-slate-800 text-slate-400"
                            }`}
                          >
                            {isEssential ? "Essential" : "Optional"}
                          </span>
                          {(q.round || 1) > 1 && (
                            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                              Follow-up R{q.round}
                            </span>
                          )}
                        </div>
                        {hasAnswer && (
                          <span className="text-[10px] font-medium text-emerald-400">
                            Answered
                          </span>
                        )}
                      </div>

                      <div className="text-xs font-medium text-slate-100">{q.question}</div>
                      {q.why_it_matters && (
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {q.why_it_matters}
                        </div>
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
                  );
                })
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => handleFollowUpQuestions(null)}
                disabled={!!busyStep}
                className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-3.5 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busyStep === "questions" && !askingGremlinSlug
                  ? "Checking..."
                  : "Ask Follow-ups / Check Readiness"}
              </button>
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
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleFollowUpQuestions([m.slug])}
                            disabled={!!busyStep}
                            title={`Let ${m.name} ask targeted clarifying questions`}
                            className="rounded-md border border-sky-500/35 bg-sky-500/10 px-2 py-1 text-[11px] font-medium text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-50"
                          >
                            {busyStep === "questions" && askingGremlinSlug === m.slug
                              ? "Asking..."
                              : "Ask"}
                          </button>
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
                        </div>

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

      {/* Step 3: Scannable Ranked Options First + Expandable Details & Collapsible Gremlin Diagnostics */}
      {session && (session.plans || []).length > 0 && (
        <section className="space-y-5">
          {/* Header & Optional Collapsible Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-white">
                4. Recommended Options ({session.plans.length})
              </h2>
              {coordinatorNote && (
                <p className="text-xs text-slate-400">{coordinatorNote}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowWeightTuners((v) => !v)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
              >
                {showWeightTuners ? "Hide Priority Sliders" : "Tune Priorities (MCDA)"}
              </button>
              <button
                type="button"
                onClick={() => setShowAgentBreakdown((v) => !v)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
              >
                {showAgentBreakdown
                  ? "Hide Gremlin Notes"
                  : `Gremlin Notes (${session.agent_results.length})`}
              </button>
            </div>
          </div>

          {/* Ranked Scannable Plan Cards */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {session.plans.map((plan) => {
              const isExpanded = !!expandedPlans[plan.id];
              const isTravel =
                session.ranking_metadata?.goal_category === "travel" ||
                Boolean(plan.search_query_place) ||
                (plan.photos || []).length > 0;
              const hasMediaOrLinks =
                (plan.photos || []).length > 0 ||
                (plan.people_feedback || []).length > 0 ||
                (plan.recommended_resources || []).length > 0;

              return (
                <div
                  key={plan.id}
                  className={`flex flex-col justify-between rounded-xl border p-5 transition ${
                    plan.rank === 1
                      ? "border-emerald-500/50 bg-slate-900/90 shadow-lg shadow-emerald-950/20"
                      : "border-slate-800 bg-slate-900/70"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
                        #{plan.rank} Best Fit
                      </span>
                      <span className="font-mono text-sm font-bold text-white">
                        {plan.mcda_score} / 100
                      </span>
                    </div>

                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-white">
                          {plan.title}
                        </h3>
                        {plan.is_non_obvious && (
                          <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
                            Creative Pick
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-300">{plan.tagline}</p>
                    </div>

                    {/* Ultra-Scannable Key Facts */}
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg bg-slate-950 p-2.5">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">
                          {isTravel ? "Place" : "Focus"}
                        </div>
                        <div className="mt-0.5 font-medium text-slate-100">
                          {plan.destination_or_focus || plan.title}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-950 p-2.5">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">
                          {isTravel ? "Distance" : "Effort"}
                        </div>
                        <div className="mt-0.5 font-medium text-slate-100">
                          {plan.distance_or_effort || plan.estimated_duration}
                        </div>
                      </div>
                      <div className="col-span-2 rounded-lg bg-slate-950 p-2.5">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">
                          Timeline Fit ({plan.estimated_duration})
                        </div>
                        <div className="mt-0.5 font-medium text-emerald-200">
                          {plan.timeline_verdict || plan.estimated_duration}
                        </div>
                      </div>
                      <div className="col-span-2 flex items-center justify-between rounded-lg bg-slate-950 px-2.5 py-2">
                        <span className="text-[10px] uppercase tracking-wide text-slate-500">
                          Estimated Cost
                        </span>
                        <span className="font-semibold text-slate-100">
                          {plan.estimated_cost}
                        </span>
                      </div>
                    </div>

                    {/* Expand / Collapse Trigger */}
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedPlans((prev) => ({
                          ...prev,
                          [plan.id]: !prev[plan.id],
                        }))
                      }
                      className="flex w-full items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs font-medium text-sky-300 transition hover:border-sky-500/40 hover:bg-slate-950"
                    >
                      <span>
                        {isExpanded
                          ? "Hide Details"
                          : isTravel
                          ? "Expand: Photos, Reviews & Plan Details"
                          : hasMediaOrLinks
                          ? "Expand: Articles, Books, Reviews & Details"
                          : "Expand: Pros, Steps & Details"}
                      </span>
                      <span>{isExpanded ? "▲" : "▼"}</span>
                    </button>

                    {/* Expanded Details Drawer */}
                    {isExpanded && (
                      <div className="space-y-3 border-t border-slate-800 pt-3 text-xs">
                        {/* Real Photos Strip (for Travel / Places) */}
                        {(plan.photos || []).length > 0 && (
                          <div>
                            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                              Photos
                            </div>
                            <div className="grid grid-cols-3 gap-2">
                              {plan.photos.map((photo, pIdx) => (
                                <a
                                  key={pIdx}
                                  href={photo.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="group overflow-hidden rounded-lg border border-slate-800 bg-slate-950"
                                  title={photo.caption}
                                >
                                  <img
                                    src={photo.url}
                                    alt={photo.caption || plan.title}
                                    loading="lazy"
                                    className="h-20 w-full object-cover transition group-hover:scale-105"
                                    onError={(e) => {
                                      e.currentTarget.style.display = "none";
                                    }}
                                  />
                                </a>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* People / Traveler Feedback */}
                        {(plan.people_feedback || []).length > 0 && (
                          <div className="rounded-lg bg-slate-950/80 p-2.5">
                            <div className="font-semibold text-amber-300">
                              What People Say
                            </div>
                            <ul className="mt-1 list-disc space-y-1 pl-4 text-slate-300">
                              {plan.people_feedback.map((fb, fIdx) => (
                                <li key={fIdx}>{fb}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Direct Articles, Books, Tutorials & Travel Guides */}
                        {(plan.recommended_resources || []).length > 0 && (
                          <div>
                            <div className="mb-1.5 font-semibold text-sky-300">
                              {isTravel ? "Guides & Reviews" : "Articles, Books & Tutorials"}
                            </div>
                            <div className="space-y-1.5">
                              {plan.recommended_resources.map((res, rIdx) => (
                                <a
                                  key={rIdx}
                                  href={res.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 p-2 transition hover:border-sky-500/40"
                                >
                                  <div className="min-w-0">
                                    <div className="truncate font-medium text-sky-200 underline decoration-sky-500/40">
                                      {res.title}
                                    </div>
                                    {res.note && (
                                      <div className="text-[11px] text-slate-400">
                                        {res.note}
                                      </div>
                                    )}
                                  </div>
                                  <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-sky-300">
                                    {res.kind}
                                  </span>
                                </a>
                              ))}
                            </div>
                          </div>
                        )}

                        {(plan.approach_steps || []).length > 0 && (
                          <div>
                            <div className="font-semibold text-slate-200">Quick Plan</div>
                            <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-slate-300">
                              {plan.approach_steps.map((step, sIdx) => (
                                <li key={sIdx}>{step}</li>
                              ))}
                            </ol>
                          </div>
                        )}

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
                          <div>
                            <span className="font-semibold text-slate-300">Score note: </span>
                            {plan.rank_explanation}
                          </div>
                          {(plan.agent_citations || []).length > 0 && (
                            <div className="mt-1">
                              <span className="font-semibold text-slate-300">Gremlins: </span>
                              {plan.agent_citations.slice(0, 2).join(" • ")}
                            </div>
                          )}
                          <div className="mt-1 font-mono text-[10px] text-slate-500">
                            {plan.tier} &bull; TOPSIS {plan.topsis_score} (#{plan.topsis_rank})
                          </div>
                        </div>
                      </div>
                    )}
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
                      : "Choose Option & Build Roadmap"}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Collapsible MCDA Weight Adjuster & TOPSIS Verification */}
          {showWeightTuners && weights && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    MCDA Scoring Weights &amp; TOPSIS Verification
                  </h3>
                  <p className="text-xs text-slate-400">
                    Adjust sliders to re-rank options immediately.
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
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

          {/* Collapsible Individual Gremlin Notes */}
          {showAgentBreakdown && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
              <h3 className="mb-3 text-sm font-semibold text-white">
                Individual Gremlin Findings ({session.agent_results.length} Agents)
              </h3>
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
                            {res.latency_ms} ms &bull; {res.provider}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setExpandedAgent(isOpen ? null : res.slug)}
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
                            <span className="font-semibold text-amber-300">Risks:</span>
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
          )}
        </section>
      )}

      {/* Step 4: Roadmap & Progress Tracker */}
      {session?.roadmap && (
        <section className="rounded-xl border border-emerald-500/30 bg-slate-900/80 p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-white">
                5. Roadmap: {session.roadmap.plan_title}
              </h2>
              <p className="mt-0.5 text-xs text-slate-300">
                {session.roadmap.overview}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="h-2.5 w-36 overflow-hidden rounded-full bg-slate-800">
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

          {(session.roadmap.recommended_resources || []).length > 0 && (
            <div className="mb-4 rounded-lg border border-sky-500/25 bg-slate-950/75 p-3">
              <div className="mb-2 text-xs font-semibold text-sky-300">
                Curated Articles, Books &amp; Guides
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {session.roadmap.recommended_resources.map((res, idx) => (
                  <a
                    key={idx}
                    href={res.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/80 p-2.5 text-xs transition hover:border-sky-500/40"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-sky-200 underline decoration-sky-500/40">
                        {res.title}
                      </div>
                      {res.note && (
                        <div className="text-[11px] text-slate-400">{res.note}</div>
                      )}
                    </div>
                    <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-sky-300">
                      {res.kind}
                    </span>
                  </a>
                ))}
              </div>
            </div>
          )}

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
