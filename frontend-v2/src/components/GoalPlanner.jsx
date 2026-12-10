import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Plus,
  Rocket,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Users,
  X,
} from "lucide-react";
import { apiRequest } from "../api";
import GremlinMascot from "./GremlinMascot";
import { resolveGremlinTheme } from "../gremlinThemes";

const STARTER_PROMPTS = [
  {
    label: "Learn Python & portfolio",
    text: "I want to learn Python, build a portfolio, and become internship-ready within three months.",
  },
  {
    label: "Small shop on a budget",
    text: "Launch a small online shop on a limited budget.",
  },
  {
    label: "Switch to data career",
    text: "Switch to a data career within a year while working full-time.",
  },
];

const CRITERIA_LABELS = {
  expected_results: "Expected Results",
  time_fit: "Time Fit",
  cost_efficiency: "Cost Efficiency",
  feasibility: "Feasibility",
  resources_fit: "Resources Fit",
  risk_safety: "Risk Safety",
};

const CRITERIA_SWATCHES = {
  expected_results: "var(--g-accent)",
  time_fit: "#0ea5e9",
  cost_efficiency: "#eab308",
  feasibility: "#10b981",
  resources_fit: "#8b5cf6",
  risk_safety: "#f97316",
};

export default function GoalPlanner({
  gremlins,
  selectedSessionId,
  newChatCounter,
  onSessionCreated,
  onLibraryRefresh,
  onTracesUpdated,
}) {
  const [goalInput, setGoalInput] = useState("");
  const [activeGoalText, setActiveGoalText] = useState("");
  const [session, setSession] = useState(null);
  const [domainSummary, setDomainSummary] = useState("");
  const [coordinatorNote, setCoordinatorNote] = useState("");

  const [answers, setAnswers] = useState({});
  const [assumptions, setAssumptions] = useState([]);
  const [newAssumption, setNewAssumption] = useState("");
  const [team, setTeam] = useState([]);
  const [weights, setWeights] = useState(null);

  const [busyStep, setBusyStep] = useState(null); // intake | analyze | rank | roadmap
  const [squadConfirmed, setSquadConfirmed] = useState(false);
  const [showStandby, setShowStandby] = useState(false);
  const [showSetupInResults, setShowSetupInResults] = useState(false);
  const [contextTab, setContextTab] = useState("questions");
  const [activeQIndex, setActiveQIndex] = useState(0);
  const [resultTab, setResultTab] = useState("plans");
  const [showWeights, setShowWeights] = useState(false);
  const [popEpoch, setPopEpoch] = useState(0);
  const [error, setError] = useState(null);
  const [expandedAgent, setExpandedAgent] = useState(null);

  const textareaRef = useRef(null);

  useEffect(() => {
    if (!selectedSessionId) {
      setSession(null);
      setActiveGoalText("");
      setDomainSummary("");
      setCoordinatorNote("");
      setAnswers({});
      setAssumptions([]);
      setTeam([]);
      setWeights(null);
      setSquadConfirmed(false);
      setShowStandby(false);
      setShowSetupInResults(false);
      setContextTab("questions");
      setActiveQIndex(0);
      setResultTab("plans");
      setError(null);
      setExpandedAgent(null);
      setGoalInput("");
      textareaRef.current?.focus();
    }
  }, [newChatCounter, selectedSessionId]);

  useEffect(() => {
    if (!selectedSessionId) return;
    if (session?.id === selectedSessionId) return;
    let cancelled = false;
    (async () => {
      try {
        setError(null);
        const { data } = await apiRequest(`/api/sessions/${selectedSessionId}`);
        if (!cancelled) {
          syncFromSession(data.session, true);
          setActiveGoalText(data.session.goal_text);
        }
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedSessionId]);

  const syncFromSession = (sess, triggerPop = false) => {
    setSession(sess);
    setAnswers(sess.context_answers || {});
    setAssumptions(sess.assumptions || []);
    setTeam(sess.team_selection?.members || []);
    setWeights(sess.mcda_weights || null);
    if (triggerPop) {
      setPopEpoch((n) => n + 1);
      const hasPlans = (sess.plans || []).length > 0;
      setSquadConfirmed(hasPlans);
      setShowSetupInResults(false);
      setActiveQIndex(0);
      setContextTab("questions");
      setResultTab(sess.roadmap ? "roadmap" : "plans");
    }
  };

  const submitGoalText = async (text) => {
    const clean = text.trim();
    if (!clean || busyStep) return;
    setActiveGoalText(clean);
    setBusyStep("intake");
    setError(null);
    setCoordinatorNote("");
    setSquadConfirmed(false);
    setShowStandby(false);
    try {
      const { data } = await apiRequest("/api/sessions/intake", {
        method: "POST",
        body: JSON.stringify({ goal_text: clean }),
      });
      syncFromSession(data.session, true);
      setDomainSummary(data.domain_summary || "");
      onSessionCreated?.(data.session.id);
      onTracesUpdated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyStep(null);
    }
  };

  const handleComposerSubmit = (e) => {
    e?.preventDefault();
    submitGoalText(goalInput);
  };

  const handleComposerKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitGoalText(goalInput);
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
    syncFromSession(data.session, false);
    onLibraryRefresh?.();
    onTracesUpdated?.();
    return data.session;
  };

  const handleConfirmAndRun = async () => {
    if (!session || busyStep) return;
    setSquadConfirmed(true);
    setBusyStep("analyze");
    setError(null);
    try {
      await saveSetup();
      const { data } = await apiRequest(`/api/sessions/${session.id}/analyze`, {
        method: "POST",
      });
      syncFromSession(data.session, false);
      setShowSetupInResults(false);
      setResultTab("plans");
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
      syncFromSession(data.session, false);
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
      syncFromSession(data.session, false);
      setResultTab("roadmap");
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
      syncFromSession(data.session, false);
    } catch (err) {
      setError(err.message);
    }
  };

  const setMemberEnabled = (slug, nextEnabled) => {
    setSquadConfirmed(false);
    setTeam((prev) =>
      prev.map((m) => (m.slug === slug ? { ...m, enabled: nextEnabled } : m))
    );
  };

  const toggleSaveGeneratedToLibrary = (slug) => {
    setTeam((prev) =>
      prev.map((m) =>
        m.slug === slug ? { ...m, save_to_library: !m.save_to_library } : m
      )
    );
  };

  const summonLibraryGremlin = (g) => {
    setSquadConfirmed(false);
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

  const identifiedMembers = team.filter((m) => m.enabled);
  const standbyTeamMembers = team.filter((m) => !m.enabled);
  const activeCount = identifiedMembers.length;

  const extraLibraryGremlins = (gremlins || []).filter(
    (g) => g.source === "user" && !team.some((m) => m.gremlin_id === g.id || m.slug === g.slug)
  );
  const totalStandbyCount = standbyTeamMembers.length + extraLibraryGremlins.length;

  const weightTotal = weights
    ? Object.keys(CRITERIA_LABELS).reduce((acc, k) => acc + (weights[k] || 0), 0) || 1
    : 1;

  // =========================================================================
  // VIEW A: SIMPLE, CLEAN START SCREEN (ONLY 3D GUIDE ACTIVE)
  // =========================================================================
  if (!session && busyStep !== "intake") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-4 pb-20 pt-6">
        <div className="w-full max-w-[660px]">
          <div className="mb-6 text-center">
            <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              What goal should we break down?
            </h1>
            <p className="mt-1.5 text-sm text-[var(--g-text-muted)]">
              Enter your goal — the right specialist Gremlins will step in when needed.
            </p>
          </div>

          {error && (
            <div className="g-badge-err mb-4 rounded-xl px-4 py-3 text-xs">
              {error}
            </div>
          )}

          <form
            data-gremlin-guide="goal-composer"
            onSubmit={handleComposerSubmit}
            className="g-card px-4 pb-3 pt-3.5 transition focus-within:border-[var(--g-accent)]"
          >
            <textarea
              ref={textareaRef}
              rows={3}
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder="Describe your goal..."
              className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-[var(--g-text)] placeholder-[var(--g-text-muted)] focus:outline-none"
            />

            <div className="mt-2 flex items-center justify-between pt-1">
              <span className="text-[11px] text-[var(--g-text-muted)]">
                Press{" "}
                <kbd className="rounded border border-[var(--g-border)] bg-[var(--g-surface-2)] px-1.5 py-0.5 font-mono text-[10px]">
                  Enter
                </kbd>{" "}
                to start
              </span>

              <button
                type="submit"
                disabled={goalInput.trim().length < 3}
                className="g-btn-cta inline-flex h-8 w-8 items-center justify-center !rounded-lg disabled:cursor-not-allowed disabled:opacity-35"
                title="Submit goal"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            </div>
          </form>

          <div
            data-gremlin-guide="starter-prompts"
            className="mt-3.5 flex flex-wrap items-center justify-center gap-2"
          >
            {STARTER_PROMPTS.map((item, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setGoalInput(item.text);
                  textareaRef.current?.focus();
                }}
                className="g-btn-secondary !rounded-full px-3.5 py-1.5 text-xs font-medium text-[var(--g-text-secondary)]"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW B: ACTIVE MISSION WORKSPACE
  // =========================================================================
  const hasPlans = (session?.plans || []).length > 0;
  const questions = session?.context_questions || [];
  const safeQIndex = Math.min(activeQIndex, Math.max(0, questions.length - 1));
  const activeQuestion = questions[safeQIndex];
  const answeredCount = Object.values(answers).filter((v) => String(v || "").trim()).length;
  const showSetupPanel = session && (!hasPlans || showSetupInResults || busyStep === "analyze");

  return (
    <div className="mx-auto w-full max-w-6xl space-y-3.5 px-4 pb-10 pt-1 sm:px-6">
      {/* Active Mission Strip */}
      <div
        data-gremlin-guide="goal-header"
        className="g-card flex flex-wrap items-center justify-between gap-2 px-4 py-3"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="g-badge-accent flex h-7 w-7 shrink-0 items-center justify-center rounded-lg">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-display truncate text-sm font-bold" title={session?.goal_text || activeGoalText}>
              {session?.goal_text || activeGoalText}
            </div>
            {(domainSummary || session?.team_selection?.reasoning || coordinatorNote) && (
              <p
                className="truncate text-[11px] text-[var(--g-text-muted)]"
                title={coordinatorNote || domainSummary || session?.team_selection?.reasoning}
              >
                {coordinatorNote || domainSummary || session?.team_selection?.reasoning}
              </p>
            )}
          </div>
        </div>

        {hasPlans && busyStep !== "analyze" && (
          <button
            type="button"
            onClick={() => setShowSetupInResults((v) => !v)}
            className="g-btn-secondary shrink-0 px-3 py-1.5 text-[11px] font-semibold"
          >
            {showSetupInResults ? "Hide squad & context" : `Edit squad (${activeCount}) & context`}
          </button>
        )}
      </div>

      {error && (
        <div className="g-badge-err rounded-xl px-4 py-2.5 text-xs">
          {error}
        </div>
      )}

      {/* Coordinator Intake Thinking State */}
      {busyStep === "intake" && (
        <div className="g-card g-pop-out mx-auto flex max-w-2xl items-center gap-4 px-5 py-4">
          <GremlinMascot
            slug="coordinator"
            state="working"
            size={84}
            showSpeech="Routing mission & hatching specialists!"
          />
          <div>
            <div className="font-display text-sm font-bold">
              Assembling your specialist Gremlin squad...
            </div>
            <p className="mt-0.5 text-xs text-[var(--g-text-muted)]">
              Matching domain roles, checking guardrails, and preparing quick scoping options.
            </p>
          </div>
        </div>
      )}

      {/* Squad Lineup + Quick Context Panel */}
      {showSetupPanel && (
        <section className="g-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-base font-bold">
                {busyStep === "analyze"
                  ? `Squad Analyzing in Parallel (${activeCount})`
                  : `Summoned Squad (${activeCount})`}
              </h2>
              <span className="g-badge-accent rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold">
                {session.team_selection?.identifier_source === "local_ollama"
                  ? "Local Ollama Router"
                  : "Gemini Router"}
              </span>
            </div>

            <div className="flex items-center gap-3">
              {totalStandbyCount > 0 && busyStep !== "analyze" && (
                <button
                  type="button"
                  onClick={() => setShowStandby((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--g-text-secondary)] hover:text-[var(--g-accent)]"
                >
                  <Users className="h-3.5 w-3.5" />
                  {showStandby ? "Hide standby" : `+ Standby (${totalStandbyCount})`}
                </button>
              )}
              <span className="hidden text-[11px] text-[var(--g-text-muted)] sm:inline">
                Hover to animate &bull; Click to poke
              </span>
            </div>
          </div>

          {(session.team_selection?.guardrail_notes || []).length > 0 && (
            <div className="g-badge-warn mb-3 rounded-xl px-3 py-1.5 text-[11px]">
              {session.team_selection.guardrail_notes.join(" • ")}
            </div>
          )}

          {identifiedMembers.length === 0 ? (
            <div
              data-gremlin-guide="summoned-squad"
              className="g-panel-recessed border-dashed p-4 text-center text-xs text-[var(--g-text-muted)]"
            >
              No Gremlins active. Click Standby above to summon one.
            </div>
          ) : (
            <div data-gremlin-guide="summoned-squad" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-6">
              {identifiedMembers.map((m, idx) => {
                const theme = resolveGremlinTheme(m);
                const mascotState =
                  busyStep === "analyze"
                    ? "working"
                    : squadConfirmed && hasPlans
                    ? "happy"
                    : "entering";
                return (
                  <div
                    key={`${popEpoch}-${m.slug}`}
                    className="g-panel-recessed g-pop-out group relative flex flex-col items-center px-2 pb-2.5 pt-2.5 text-center transition hover:border-[var(--g-accent)] hover:bg-[var(--g-surface)]"
                    style={{ animationDelay: `${idx * 65}ms` }}
                    title={m.role}
                  >
                    {busyStep !== "analyze" && (
                      <button
                        type="button"
                        onClick={() => setMemberEnabled(m.slug, false)}
                        title="Bench this Gremlin"
                        className="absolute right-1.5 top-1.5 rounded-full p-0.5 text-[var(--g-text-muted)] opacity-0 transition hover:bg-[var(--g-surface-hover)] hover:text-[var(--g-text)] group-hover:opacity-100"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}

                    <GremlinMascot
                      gremlin={m}
                      state={mascotState}
                      size={74}
                      popDelayMs={idx * 65}
                    />

                    <div className="mt-1 flex flex-wrap items-center justify-center gap-1">
                      <span className="font-display truncate text-[11px] font-bold">
                        {m.name.replace(" Gremlin", "")}
                      </span>
                      {m.source !== "default" && <SourceBadge source={m.source} />}
                    </div>

                    <span className="line-clamp-1 text-[10px] text-[var(--g-text-muted)]">
                      {busyStep === "analyze" ? theme.actionLabel : theme.label}
                    </span>

                    {m.source === "system_generated" && !m.gremlin_id && (
                      <button
                        type="button"
                        onClick={() => toggleSaveGeneratedToLibrary(m.slug)}
                        className={`mt-1 text-[10px] font-semibold underline ${
                          m.save_to_library
                            ? "text-[var(--g-accent)]"
                            : "text-[var(--g-text-muted)] hover:text-[var(--g-text)]"
                        }`}
                      >
                        {m.save_to_library ? "Saving to Forge" : "+ Save to Forge"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {showStandby && totalStandbyCount > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[var(--g-border)] pt-2.5">
              {standbyTeamMembers.map((m) => (
                <button
                  key={m.slug}
                  type="button"
                  onClick={() => setMemberEnabled(m.slug, true)}
                  className="g-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold"
                >
                  <Plus className="h-3 w-3 text-[var(--g-accent)]" />
                  {m.name}
                </button>
              ))}
              {extraLibraryGremlins.map((ug) => (
                <button
                  key={ug.id}
                  type="button"
                  onClick={() => summonLibraryGremlin(ug)}
                  className="g-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold"
                >
                  <Plus className="h-3 w-3 text-[var(--g-accent)]" />
                  {ug.name}
                </button>
              ))}
            </div>
          )}

          {/* Compact Tabbed Context Panel */}
          {busyStep !== "analyze" && (
            <div data-gremlin-guide="context-panel" className="g-panel-recessed mt-3.5 p-3.5">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setContextTab("questions")}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      contextTab === "questions"
                        ? "bg-[var(--g-accent)] text-[var(--g-accent-fg)]"
                        : "text-[var(--g-text-secondary)] hover:bg-[var(--g-surface-hover)]"
                    }`}
                  >
                    Quick Questions ({answeredCount}/{questions.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setContextTab("assumptions")}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      contextTab === "assumptions"
                        ? "bg-[var(--g-accent)] text-[var(--g-accent-fg)]"
                        : "text-[var(--g-text-secondary)] hover:bg-[var(--g-surface-hover)]"
                    }`}
                  >
                    Assumptions ({assumptions.length})
                  </button>
                </div>

                {contextTab === "questions" && questions.length > 1 && (
                  <div className="flex items-center gap-1">
                    {questions.map((qItem, idx) => {
                      const isCurr = idx === safeQIndex;
                      const isAns = Boolean(String(answers[qItem.id] || "").trim());
                      return (
                        <button
                          key={qItem.id}
                          type="button"
                          onClick={() => setActiveQIndex(idx)}
                          className={`h-6 w-6 rounded-full font-mono text-[11px] font-bold transition ${
                            isCurr
                              ? "bg-[var(--g-accent)] text-[var(--g-accent-fg)]"
                              : isAns
                              ? "border border-[var(--g-accent)] bg-[var(--g-surface)] text-[var(--g-text)]"
                              : "border border-[var(--g-border)] bg-[var(--g-surface)] text-[var(--g-text-muted)]"
                          }`}
                          title={qItem.question}
                        >
                          {idx + 1}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {contextTab === "questions" && activeQuestion && (
                <div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--g-text)]">
                      {activeQuestion.question}
                    </span>
                    {activeQuestion.why_it_matters && (
                      <span className="text-[11px] text-[var(--g-text-muted)]">
                        {activeQuestion.why_it_matters}
                      </span>
                    )}
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {(activeQuestion.quick_picks || []).map((pick) => {
                      const selected = answers[activeQuestion.id] === pick;
                      return (
                        <button
                          key={pick}
                          type="button"
                          onClick={() => {
                            setAnswers((prev) => ({
                              ...prev,
                              [activeQuestion.id]: selected ? "" : pick,
                            }));
                            if (!selected && safeQIndex < questions.length - 1) {
                              setTimeout(
                                () => setActiveQIndex((i) => Math.min(questions.length - 1, i + 1)),
                                180
                              );
                            }
                          }}
                          className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                            selected
                              ? "border-[var(--g-accent)] bg-[var(--g-accent)] text-[var(--g-accent-fg)]"
                              : "border-[var(--g-border)] bg-[var(--g-surface)] text-[var(--g-text-secondary)] hover:border-[var(--g-accent)]"
                          }`}
                        >
                          {pick}
                        </button>
                      );
                    })}
                    <input
                      type="text"
                      value={
                        (activeQuestion.quick_picks || []).includes(answers[activeQuestion.id])
                          ? ""
                          : answers[activeQuestion.id] || ""
                      }
                      onChange={(e) =>
                        setAnswers((prev) => ({ ...prev, [activeQuestion.id]: e.target.value }))
                      }
                      placeholder="Or type custom..."
                      className="g-input min-w-[150px] flex-1 !bg-[var(--g-surface)] px-3 py-1 text-xs"
                    />
                  </div>
                </div>
              )}

              {contextTab === "assumptions" && (
                <div>
                  <div className="flex flex-wrap gap-1.5">
                    {assumptions.map((item, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--g-border)] bg-[var(--g-surface)] px-2.5 py-1 text-xs text-[var(--g-text-secondary)]"
                      >
                        {item}
                        <button
                          type="button"
                          onClick={() =>
                            setAssumptions((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-[var(--g-text-muted)] hover:text-rose-500"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="mt-2 flex gap-2">
                    <input
                      type="text"
                      value={newAssumption}
                      onChange={(e) => setNewAssumption(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          if (!newAssumption.trim()) return;
                          setAssumptions((prev) => [...prev, newAssumption.trim()]);
                          setNewAssumption("");
                        }
                      }}
                      placeholder="Add or adjust an assumption..."
                      className="g-input flex-1 !bg-[var(--g-surface)] px-3 py-1 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newAssumption.trim()) return;
                        setAssumptions((prev) => [...prev, newAssumption.trim()]);
                        setNewAssumption("");
                      }}
                      className="g-btn-secondary !bg-[var(--g-surface)] px-3 py-1 text-xs font-semibold"
                    >
                      Add
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Action Footer */}
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => saveSetup()}
              disabled={!!busyStep}
              className="text-xs font-semibold text-[var(--g-text-muted)] underline-offset-2 hover:text-[var(--g-text)] hover:underline"
            >
              Save draft
            </button>

            <button
              type="button"
              onClick={handleConfirmAndRun}
              disabled={!!busyStep || activeCount === 0}
              className="g-btn-cta inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Rocket className="h-3.5 w-3.5" />
              {busyStep === "analyze"
                ? `Running ${activeCount} Gremlins in parallel...`
                : hasPlans
                ? `Re-run ${activeCount} Gremlins`
                : `Confirm & Unleash ${activeCount} Gremlins`}
            </button>
          </div>
        </section>
      )}

      {/* Segmented Results Workspace (Plans | Briefings | Roadmap) */}
      {session && hasPlans && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div data-gremlin-guide="results-tabs" className="g-panel-recessed inline-flex p-1">
              <button
                type="button"
                onClick={() => setResultTab("plans")}
                className={`rounded-[calc(var(--g-radius-pill)*0.8)] px-3.5 py-1.5 text-xs font-bold transition ${
                  resultTab === "plans"
                    ? "bg-[var(--g-surface)] text-[var(--g-text)] shadow-xs"
                    : "text-[var(--g-text-secondary)] hover:text-[var(--g-text)]"
                }`}
              >
                Ranked Plans ({session.plans.length})
              </button>
              <button
                type="button"
                onClick={() => setResultTab("briefings")}
                className={`rounded-[calc(var(--g-radius-pill)*0.8)] px-3.5 py-1.5 text-xs font-bold transition ${
                  resultTab === "briefings"
                    ? "bg-[var(--g-surface)] text-[var(--g-text)] shadow-xs"
                    : "text-[var(--g-text-secondary)] hover:text-[var(--g-text)]"
                }`}
              >
                Gremlin Briefings ({session.agent_results.length})
              </button>
              {session.roadmap && (
                <button
                  type="button"
                  onClick={() => setResultTab("roadmap")}
                  className={`rounded-[calc(var(--g-radius-pill)*0.8)] px-3.5 py-1.5 text-xs font-bold transition ${
                    resultTab === "roadmap"
                      ? "bg-[var(--g-surface)] text-[var(--g-text)] shadow-xs"
                      : "text-[var(--g-text-secondary)] hover:text-[var(--g-text)]"
                  }`}
                >
                  Roadmap ({session.roadmap_progress_pct || 0}%)
                </button>
              )}
            </div>

            {resultTab === "plans" && weights && (
              <div data-gremlin-guide="mcda-controls" className="flex items-center gap-2">
                <span
                  className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                    session.ranking_metadata?.top_choice_stable ? "g-badge-ok" : "g-badge-warn"
                  }`}
                >
                  {session.ranking_metadata?.top_choice_stable
                    ? "TOPSIS agrees #1"
                    : "TOPSIS differs"}
                </span>
                <button
                  type="button"
                  onClick={() => setShowWeights((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold ${
                    showWeights ? "g-btn-cta" : "g-btn-secondary"
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Tune priorities
                </button>
              </div>
            )}
          </div>

          {resultTab === "plans" && (
            <div className="space-y-4">
              {weights && showWeights && (
                <div className="g-card p-4">
                  <div className="mb-3 flex h-2 w-full overflow-hidden rounded-full bg-[var(--g-surface-2)]">
                    {Object.keys(CRITERIA_LABELS).map((key) => {
                      const pct = ((weights[key] || 0) / weightTotal) * 100;
                      return (
                        <div
                          key={key}
                          style={{ width: `${pct}%`, backgroundColor: CRITERIA_SWATCHES[key] }}
                          className="transition-all duration-200"
                          title={`${CRITERIA_LABELS[key]}: ${Math.round(pct)}%`}
                        />
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                    {Object.entries(CRITERIA_LABELS).map(([key, label]) => (
                      <div key={key} className="g-panel-recessed p-2.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="flex items-center gap-1.5 font-semibold">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: CRITERIA_SWATCHES[key] }}
                            />
                            {label}
                          </span>
                          <span className="font-mono font-bold">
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
                          style={{ accentColor: "var(--g-accent)" }}
                          className="mt-1.5 w-full"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div data-gremlin-guide="ranked-plans" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {session.plans.map((plan) => (
                  <div
                    key={plan.id}
                    className={`flex flex-col justify-between p-4 transition ${
                      plan.rank === 1 ? "g-card-strong" : "g-card"
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            plan.rank === 1
                              ? "bg-[var(--g-accent)] text-[var(--g-accent-fg)]"
                              : "g-panel-recessed text-[var(--g-text-secondary)]"
                          }`}
                        >
                          {plan.rank === 1 && <Trophy className="h-3 w-3" />}
                          #{plan.rank} &bull; {plan.tier}
                        </span>
                        <span className="font-mono text-xs font-bold">
                          {plan.mcda_score}/100
                        </span>
                      </div>

                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--g-surface-2)]">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.min(100, Math.max(0, plan.mcda_score))}%`,
                            backgroundColor:
                              plan.rank === 1 ? "var(--g-accent)" : "var(--g-text-muted)",
                          }}
                        />
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-display text-base font-bold">{plan.title}</h3>
                          {plan.is_non_obvious && (
                            <span className="g-badge-warn rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                              Wildcard
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs leading-snug text-[var(--g-text-secondary)]">
                          {plan.tagline}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="g-panel-recessed p-2">
                          <div className="flex items-center gap-1 text-[11px] text-[var(--g-text-muted)]">
                            <Clock className="h-3 w-3" /> Duration
                          </div>
                          <div className="font-bold">{plan.estimated_duration}</div>
                        </div>
                        <div className="g-panel-recessed p-2">
                          <div className="flex items-center gap-1 text-[11px] text-[var(--g-text-muted)]">
                            <Coins className="h-3 w-3" /> Cost
                          </div>
                          <div className="font-bold">{plan.estimated_cost}</div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div>
                          <div className="font-bold" style={{ color: "var(--g-ok-text)" }}>
                            Pros
                          </div>
                          <ul className="mt-0.5 list-disc pl-3.5 text-[var(--g-text-secondary)]">
                            {(plan.pros || []).slice(0, 2).map((p, i) => (
                              <li key={i}>{p}</li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <div className="font-bold" style={{ color: "var(--g-warn-text)" }}>
                            Trade-offs
                          </div>
                          <ul className="mt-0.5 list-disc pl-3.5 text-[var(--g-text-secondary)]">
                            {(plan.cons || []).slice(0, 2).map((c, i) => (
                              <li key={i}>{c}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleGenerateRoadmap(plan.id)}
                      disabled={!!busyStep}
                      className={`mt-3 w-full px-3.5 py-2 text-xs font-bold ${
                        session.selected_plan_id === plan.id || plan.rank === 1
                          ? "g-btn-cta"
                          : "g-btn-secondary"
                      }`}
                    >
                      {busyStep === "roadmap"
                        ? "Building Roadmap..."
                        : session.selected_plan_id === plan.id
                        ? "Open / Rebuild Roadmap"
                        : "Choose Plan & Build Roadmap"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {resultTab === "briefings" && (
            <div
              data-gremlin-guide="specialist-briefings"
              className="g-card divide-y divide-[var(--g-border)]"
            >
              {session.agent_results.map((res, idx) => {
                const isOpen = expandedAgent === res.slug;
                return (
                  <div key={`${res.slug}-${idx}`} className="p-3.5">
                    <div className="flex items-start gap-3">
                      <div className="shrink-0">
                        <GremlinMascot
                          slug={res.slug}
                          gremlin={res}
                          state={isOpen ? "working" : "idle"}
                          size={54}
                        />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-sm font-bold">{res.name}</span>
                          <button
                            type="button"
                            onClick={() => setExpandedAgent(isOpen ? null : res.slug)}
                            className="g-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold"
                          >
                            {isOpen ? (
                              <>
                                Hide <ChevronUp className="h-3.5 w-3.5" />
                              </>
                            ) : (
                              <>
                                Details <ChevronDown className="h-3.5 w-3.5" />
                              </>
                            )}
                          </button>
                        </div>

                        <p className="mt-0.5 text-xs leading-relaxed text-[var(--g-text-secondary)]">
                          {res.analysis?.summary}
                        </p>

                        {isOpen && (
                          <div className="mt-2.5 grid grid-cols-1 gap-3 border-t border-[var(--g-border)] pt-2.5 text-xs md:grid-cols-3">
                            <div>
                              <span className="font-bold">Findings</span>
                              <ul className="mt-1 list-disc pl-4 text-[var(--g-text-secondary)]">
                                {(res.analysis?.key_findings || []).map((f, i) => (
                                  <li key={i}>{f}</li>
                                ))}
                              </ul>
                            </div>
                            <div>
                              <span className="font-bold" style={{ color: "var(--g-warn-text)" }}>
                                Risks
                              </span>
                              <ul className="mt-1 list-disc pl-4 text-[var(--g-text-secondary)]">
                                {(res.analysis?.constraints_or_risks || []).map((r, i) => (
                                  <li key={i}>{r}</li>
                                ))}
                              </ul>
                            </div>
                            <div>
                              <span className="font-bold" style={{ color: "var(--g-ok-text)" }}>
                                Recommendations
                              </span>
                              <ul className="mt-1 list-disc pl-4 text-[var(--g-text-secondary)]">
                                {(res.analysis?.recommendations || []).map((rec, i) => (
                                  <li key={i}>{rec}</li>
                                ))}
                              </ul>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {resultTab === "roadmap" && session?.roadmap && (
            <div data-gremlin-guide="roadmap-tracker" className="g-card-strong p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <GremlinMascot
                    slug="strategist"
                    state={(session.roadmap_progress_pct || 0) >= 100 ? "happy" : "idle"}
                    size={64}
                    showSpeech={
                      (session.roadmap_progress_pct || 0) >= 100
                        ? "100% complete! Squad victory!"
                        : null
                    }
                  />
                  <div>
                    <h2 className="font-display text-lg font-bold">
                      {session.roadmap.plan_title}
                    </h2>
                    <p className="mt-0.5 text-xs text-[var(--g-text-secondary)]">
                      {session.roadmap.overview}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="h-2.5 w-36 overflow-hidden rounded-full bg-[var(--g-surface-2)]">
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${session.roadmap_progress_pct || 0}%`,
                        backgroundColor: "var(--g-accent)",
                      }}
                    />
                  </div>
                  <span className="inline-flex items-center gap-1 font-mono text-xs font-bold">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[var(--g-accent)]" />
                    {session.roadmap_progress_pct || 0}%
                  </span>
                </div>
              </div>

              {(session.roadmap.milestones || []).length > 0 && (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {session.roadmap.milestones.map((m, i) => (
                    <span
                      key={i}
                      className="g-badge-accent rounded-full px-2.5 py-0.5 text-xs font-semibold"
                    >
                      {i + 1}. {m}
                    </span>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                {(session.roadmap.tasks || []).map((task) => (
                  <label
                    key={task.id}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                      task.done
                        ? "border-[var(--g-border)] bg-[var(--g-surface-2)]/70 opacity-75"
                        : "border-[var(--g-border)] bg-[var(--g-surface)] hover:border-[var(--g-accent)]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={!!task.done}
                      onChange={(e) => handleToggleTask(task.id, e.target.checked)}
                      style={{ accentColor: "var(--g-accent)" }}
                      className="mt-0.5 h-4 w-4 rounded"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`text-xs font-bold ${
                            task.done ? "line-through text-[var(--g-text-muted)]" : ""
                          }`}
                        >
                          [{task.id}] {task.title}
                        </span>
                        <span className="g-panel-recessed px-2 py-0.5 font-mono text-[10px] text-[var(--g-text-secondary)]">
                          {task.phase} &bull; {task.timeframe}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--g-text-secondary)]">
                        {task.description}
                      </p>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function SourceBadge({ source }) {
  const styles = {
    default: "g-panel-recessed text-[var(--g-text-secondary)]",
    system_generated: "g-badge-warn",
    user: "g-badge-accent",
  };
  const labels = {
    default: "Core",
    system_generated: "Hatched",
    user: "Custom",
  };
  return (
    <span className={`rounded-md px-1.5 py-0.5 font-mono text-[9px] font-semibold ${styles[source] || styles.default}`}>
      {labels[source] || source}
    </span>
  );
}
