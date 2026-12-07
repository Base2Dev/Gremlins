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

const CRITERIA_COLORS = {
  expected_results: "bg-[#141413]",
  time_fit: "bg-[#5C5A54]",
  cost_efficiency: "bg-[#C96442]",
  feasibility: "bg-[#8C887F]",
  resources_fit: "bg-[#A89F91]",
  risk_safety: "bg-[#D97706]",
};

function getTimeGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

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
  const [contextTab, setContextTab] = useState("questions"); // questions | assumptions
  const [activeQIndex, setActiveQIndex] = useState(0);
  const [resultTab, setResultTab] = useState("plans"); // plans | briefings | roadmap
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
  // VIEW A: CLAUDE / GEMINI STARTING "NEW CHAT" LANDING STATE
  // =========================================================================
  if (!session && busyStep !== "intake") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-4 pb-20 pt-8">
        <div className="w-full max-w-[680px]">
          <div className="mb-7 flex flex-col items-center text-center">
            <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#F3EFE6] text-[#C96442]">
              <Sparkles className="h-5 w-5" />
            </div>
            <h1 className="font-serif-display text-3xl font-normal tracking-tight text-[#141413] sm:text-4xl">
              {getTimeGreeting()}, what are we planning?
            </h1>
            <p className="mt-2 text-sm text-[#6E6B63]">
              Describe your goal below — only the specialist Gremlins you need will pop out.
            </p>
          </div>

          {error && (
            <div className="mb-4 rounded-xl border border-[#E8C5C5] bg-[#FDF2F2] px-4 py-3 text-xs text-[#991B1B]">
              {error}
            </div>
          )}

          <form
            data-gremlin-guide="goal-composer"
            onSubmit={handleComposerSubmit}
            className="rounded-3xl border border-[#E2DDD2] bg-white px-4 pb-3 pt-4 shadow-[0_2px_12px_rgba(20,20,19,0.04)] transition focus-within:border-[#C9C2B4] focus-within:shadow-[0_4px_20px_rgba(20,20,19,0.07)]"
          >
            <textarea
              ref={textareaRef}
              rows={3}
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder="How can the Gremlins help you plan today?"
              className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-[#141413] placeholder-[#9E9A90] focus:outline-none"
            />

            <div className="mt-2 flex items-center justify-between pt-1">
              <span className="text-[11px] text-[#8C887F]">
                Press <kbd className="rounded border border-[#E5E0D5] bg-[#FAF9F6] px-1.5 py-0.5 font-mono text-[10px]">Enter</kbd> to summon specialists
              </span>

              <button
                type="submit"
                disabled={goalInput.trim().length < 3}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-xl transition ${
                  goalInput.trim().length >= 3
                    ? "bg-[#C96442] text-white hover:bg-[#B55636]"
                    : "cursor-not-allowed bg-[#EDE9E0] text-[#ABA79E]"
                }`}
                title="Summon Gremlins"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            </div>
          </form>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2" data-gremlin-guide="starter-prompts">
            {STARTER_PROMPTS.map((item, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setGoalInput(item.text);
                  textareaRef.current?.focus();
                }}
                className="rounded-full border border-[#E5E0D5] bg-[#FAF9F6] px-3.5 py-1.5 text-xs font-medium text-[#5C5A54] transition hover:border-[#CFC8B8] hover:bg-white hover:text-[#141413]"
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
  // VIEW B: VIEWPORT-FIT CONVERSATIONAL FLOW (NO FORCED SCROLLING)
  // =========================================================================
  const hasPlans = (session?.plans || []).length > 0;
  const questions = session?.context_questions || [];
  const safeQIndex = Math.min(activeQIndex, Math.max(0, questions.length - 1));
  const activeQuestion = questions[safeQIndex];
  const answeredCount = Object.values(answers).filter((v) => String(v || "").trim()).length;
  const showSetupPanel = session && (!hasPlans || showSetupInResults || busyStep === "analyze");

  return (
    <div className="mx-auto w-full max-w-5xl space-y-3.5 px-4 pb-8 pt-1 sm:px-6">
      {/* Compact Header Strip: User Goal + Coordinator Note */}
      <div
        data-gremlin-guide="goal-header"
        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E6E2D8] bg-white px-4 py-2.5"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#F3EFE6] text-[#C96442]">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-[#141413]" title={session?.goal_text || activeGoalText}>
              {session?.goal_text || activeGoalText}
            </div>
            {(domainSummary || session?.team_selection?.reasoning) && (
              <p className="truncate text-[11px] text-[#6E6B63]" title={domainSummary || session?.team_selection?.reasoning}>
                {domainSummary || session?.team_selection?.reasoning}
              </p>
            )}
          </div>
        </div>

        {hasPlans && busyStep !== "analyze" && (
          <button
            type="button"
            onClick={() => setShowSetupInResults((v) => !v)}
            className="shrink-0 rounded-lg border border-[#E2DDD2] bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-medium text-[#141413] hover:bg-[#F0ECE1]"
          >
            {showSetupInResults ? "Hide squad & context" : `Edit squad (${activeCount}) & context`}
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-[#E8C5C5] bg-[#FDF2F2] px-4 py-2.5 text-xs text-[#991B1B]">
          {error}
        </div>
      )}

      {/* Coordinator Intake Thinking State */}
      {busyStep === "intake" && (
        <div className="g-pop-out mx-auto flex max-w-2xl items-center gap-4 rounded-2xl border border-[#E6E2D8] bg-white px-5 py-4">
          <GremlinMascot
            slug="coordinator"
            state="working"
            size={84}
            showSpeech="Summoning the right specialists!"
          />
          <div>
            <div className="text-sm font-semibold text-[#141413]">
              Reading your goal &amp; identifying Gremlins...
            </div>
            <p className="mt-0.5 text-xs text-[#6E6B63]">
              Selecting only the specialists needed and preparing quick clarifying options.
            </p>
          </div>
        </div>
      )}

      {/* Turn 1: Compact Single-Screen Squad + 1-at-a-Time Context Panel */}
      {showSetupPanel && (
        <section className="rounded-2xl border border-[#E6E2D8] bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="font-serif-display text-base font-medium text-[#141413]">
                {busyStep === "analyze"
                  ? `Working in parallel (${activeCount})`
                  : `Summoned Gremlins (${activeCount})`}
              </h2>
              <span className="rounded-full border border-[#E5E0D5] bg-[#FAF9F6] px-2 py-0.5 text-[10px] font-medium text-[#5C5A54]">
                {session.team_selection?.identifier_source === "local_ollama"
                  ? "Local Ollama"
                  : "Gemini Identifier"}
              </span>
            </div>

            <div className="flex items-center gap-3">
              {totalStandbyCount > 0 && busyStep !== "analyze" && (
                <button
                  type="button"
                  onClick={() => setShowStandby((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6E6B63] hover:text-[#141413]"
                >
                  <Users className="h-3 w-3" />
                  {showStandby ? "Hide standby" : `+ Standby (${totalStandbyCount})`}
                </button>
              )}
              <span className="hidden text-[11px] text-[#8C887F] sm:inline">
                Hover to animate &bull; Click to poke
              </span>
            </div>
          </div>

          {(session.team_selection?.guardrail_notes || []).length > 0 && (
            <div className="mb-3 rounded-xl border border-[#EED3C8] bg-[#FBF2EE] px-3 py-1.5 text-[11px] text-[#9A4227]">
              {session.team_selection.guardrail_notes.join(" • ")}
            </div>
          )}

          {/* Single Compact Horizontal Row of Popped-Out Gremlins */}
          {identifiedMembers.length === 0 ? (
            <div data-gremlin-guide="summoned-squad" className="rounded-xl border border-dashed border-[#DFDAD0] bg-[#FAF9F6] p-4 text-center text-xs text-[#6E6B63]">
              No Gremlins active. Click Standby above to summon one.
            </div>
          ) : (
            <div data-gremlin-guide="summoned-squad" className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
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
                    className="g-pop-out group relative flex flex-col items-center rounded-xl border border-[#ECE8DF] bg-[#FAF9F6] px-2 pb-2 pt-2.5 text-center transition hover:border-[#D4CFC3] hover:bg-white"
                    style={{ animationDelay: `${idx * 70}ms` }}
                    title={m.role}
                  >
                    {busyStep !== "analyze" && (
                      <button
                        type="button"
                        onClick={() => setMemberEnabled(m.slug, false)}
                        title="Bench this Gremlin"
                        className="absolute right-1.5 top-1.5 rounded-full p-0.5 text-[#9E9A90] opacity-0 transition hover:bg-[#F0ECE1] hover:text-[#141413] group-hover:opacity-100"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}

                    <GremlinMascot
                      gremlin={m}
                      state={mascotState}
                      size={74}
                      popDelayMs={idx * 70}
                    />

                    <div className="mt-1 flex items-center justify-center gap-1">
                      <span className="truncate text-[11px] font-semibold text-[#141413]">
                        {m.name.replace(" Gremlin", "")}
                      </span>
                      {m.source !== "default" && <SourceBadge source={m.source} />}
                    </div>

                    <span className="line-clamp-1 text-[10px] text-[#6E6B63]">
                      {busyStep === "analyze" ? theme.actionLabel : theme.label}
                    </span>

                    {m.source === "system_generated" && !m.gremlin_id && (
                      <button
                        type="button"
                        onClick={() => toggleSaveGeneratedToLibrary(m.slug)}
                        className={`mt-1 text-[10px] font-medium underline ${
                          m.save_to_library
                            ? "text-[#C96442]"
                            : "text-[#6E6B63] hover:text-[#141413]"
                        }`}
                      >
                        {m.save_to_library ? "Saving" : "+ Save"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {showStandby && totalStandbyCount > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[#F0ECE1] pt-2.5">
              {standbyTeamMembers.map((m) => (
                <button
                  key={m.slug}
                  type="button"
                  onClick={() => setMemberEnabled(m.slug, true)}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E2DDD2] bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-medium text-[#141413] transition hover:border-[#141413] hover:bg-white"
                >
                  <Plus className="h-3 w-3 text-[#C96442]" />
                  {m.name}
                </button>
              ))}
              {extraLibraryGremlins.map((ug) => (
                <button
                  key={ug.id}
                  type="button"
                  onClick={() => summonLibraryGremlin(ug)}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E2DDD2] bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-medium text-[#141413] transition hover:border-[#141413] hover:bg-white"
                >
                  <Plus className="h-3 w-3 text-[#C96442]" />
                  {ug.name}
                </button>
              ))}
            </div>
          )}

          {/* Compact Tabbed Context Panel (1 Question at a Time OR Assumptions) */}
          {busyStep !== "analyze" && (
            <div data-gremlin-guide="context-panel" className="mt-3.5 rounded-xl border border-[#ECE8DF] bg-[#FAF9F6] p-3.5">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setContextTab("questions")}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      contextTab === "questions"
                        ? "bg-[#141413] text-white"
                        : "text-[#5C5A54] hover:bg-[#EAE6DC]"
                    }`}
                  >
                    Quick Questions ({answeredCount}/{questions.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setContextTab("assumptions")}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      contextTab === "assumptions"
                        ? "bg-[#141413] text-white"
                        : "text-[#5C5A54] hover:bg-[#EAE6DC]"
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
                          className={`h-6 w-6 rounded-full text-[11px] font-semibold transition ${
                            isCurr
                              ? "bg-[#C96442] text-white"
                              : isAns
                              ? "border border-[#141413] bg-white text-[#141413]"
                              : "border border-[#DFDAD0] bg-white text-[#6E6B63] hover:border-[#B8B2A6]"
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
                    <span className="text-xs font-semibold text-[#141413]">
                      {activeQuestion.question}
                    </span>
                    {activeQuestion.why_it_matters && (
                      <span className="text-[11px] text-[#8C887F]">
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
                          className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                            selected
                              ? "border-[#141413] bg-[#141413] text-white"
                              : "border-[#E2DDD2] bg-white text-[#3D3C38] hover:border-[#B8B2A6]"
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
                      className="min-w-[150px] flex-1 rounded-full border border-[#E2DDD2] bg-white px-3 py-1 text-xs text-[#141413] placeholder-[#9E9A90] focus:border-[#141413] focus:outline-none"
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
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#E2DDD2] bg-white px-2.5 py-1 text-xs text-[#3D3C38]"
                      >
                        {item}
                        <button
                          type="button"
                          onClick={() =>
                            setAssumptions((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-[#8C887F] hover:text-[#B91C1C]"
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
                      className="flex-1 rounded-lg border border-[#E2DDD2] bg-white px-3 py-1 text-xs text-[#141413] placeholder-[#9E9A90] focus:border-[#141413] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newAssumption.trim()) return;
                        setAssumptions((prev) => [...prev, newAssumption.trim()]);
                        setNewAssumption("");
                      }}
                      className="rounded-lg border border-[#E2DDD2] bg-white px-3 py-1 text-xs font-medium text-[#141413] hover:bg-[#F0ECE1]"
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
              className="text-xs font-medium text-[#6E6B63] underline-offset-2 hover:text-[#141413] hover:underline"
            >
              Save draft
            </button>

            <button
              type="button"
              onClick={handleConfirmAndRun}
              disabled={!!busyStep || activeCount === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-[#141413] px-5 py-2 text-xs font-semibold text-white transition hover:bg-[#2C2C2A] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Rocket className="h-3.5 w-3.5 text-[#C96442]" />
              {busyStep === "analyze"
                ? `Running ${activeCount} Gremlins in parallel...`
                : hasPlans
                ? `Re-run ${activeCount} Gremlins`
                : `Confirm & Unleash ${activeCount} Gremlins`}
            </button>
          </div>
        </section>
      )}

      {/* Turn 2 & 3: Segmented Results Workspace (Plans | Briefings | Roadmap) */}
      {session && hasPlans && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div data-gremlin-guide="results-tabs" className="inline-flex rounded-xl border border-[#E5E0D5] bg-[#F5F3EE] p-1">
              <button
                type="button"
                onClick={() => setResultTab("plans")}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  resultTab === "plans"
                    ? "bg-white text-[#141413] shadow-2xs"
                    : "text-[#5C5A54] hover:text-[#141413]"
                }`}
              >
                Ranked Plans ({session.plans.length})
              </button>
              <button
                type="button"
                onClick={() => setResultTab("briefings")}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  resultTab === "briefings"
                    ? "bg-white text-[#141413] shadow-2xs"
                    : "text-[#5C5A54] hover:text-[#141413]"
                }`}
              >
                Gremlin Briefings ({session.agent_results.length})
              </button>
              {session.roadmap && (
                <button
                  type="button"
                  onClick={() => setResultTab("roadmap")}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                    resultTab === "roadmap"
                      ? "bg-white text-[#141413] shadow-2xs"
                      : "text-[#5C5A54] hover:text-[#141413]"
                  }`}
                >
                  Roadmap ({session.roadmap_progress_pct || 0}%)
                </button>
              )}
            </div>

            {resultTab === "plans" && weights && (
              <div data-gremlin-guide="mcda-controls" className="flex items-center gap-2">
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    session.ranking_metadata?.top_choice_stable
                      ? "border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]"
                      : "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
                  }`}
                >
                  {session.ranking_metadata?.top_choice_stable
                    ? "TOPSIS agrees #1"
                    : "TOPSIS differs"}
                </span>
                <button
                  type="button"
                  onClick={() => setShowWeights((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                    showWeights
                      ? "border-[#141413] bg-[#141413] text-white"
                      : "border-[#E2DDD2] bg-white text-[#141413] hover:bg-[#FAF9F6]"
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
                <div className="rounded-2xl border border-[#E6E2D8] bg-white p-4">
                  <div className="mb-3 flex h-1.5 w-full overflow-hidden rounded-full bg-[#EFECE4]">
                    {Object.keys(CRITERIA_LABELS).map((key) => {
                      const pct = ((weights[key] || 0) / weightTotal) * 100;
                      return (
                        <div
                          key={key}
                          style={{ width: `${pct}%` }}
                          className={`${CRITERIA_COLORS[key]} transition-all duration-200`}
                          title={`${CRITERIA_LABELS[key]}: ${Math.round(pct)}%`}
                        />
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                    {Object.entries(CRITERIA_LABELS).map(([key, label]) => (
                      <div key={key} className="rounded-xl border border-[#ECE8DF] bg-[#FAF9F6] p-2.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="flex items-center gap-1 font-medium text-[#141413]">
                            <span className={`h-2 w-2 rounded-full ${CRITERIA_COLORS[key]}`} />
                            {label}
                          </span>
                          <span className="font-mono font-semibold text-[#141413]">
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
                          className="mt-1.5 w-full accent-[#141413]"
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
                    className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                      plan.rank === 1
                        ? "border-[#141413] bg-white"
                        : "border-[#E6E2D8] bg-white"
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            plan.rank === 1
                              ? "bg-[#141413] text-white"
                              : "border border-[#E5E0D5] bg-[#FAF9F6] text-[#3D3C38]"
                          }`}
                        >
                          {plan.rank === 1 && <Trophy className="h-3 w-3 text-[#C96442]" />}
                          #{plan.rank} &bull; {plan.tier}
                        </span>
                        <span className="font-mono text-xs font-semibold text-[#141413]">
                          {plan.mcda_score}/100
                        </span>
                      </div>

                      <div className="h-1 w-full overflow-hidden rounded-full bg-[#EFECE4]">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            plan.rank === 1 ? "bg-[#C96442]" : "bg-[#8C887F]"
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, plan.mcda_score))}%` }}
                        />
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-serif-display text-base font-medium text-[#141413]">{plan.title}</h3>
                          {plan.is_non_obvious && (
                            <span className="rounded-md border border-[#EED3C8] bg-[#FBF2EE] px-1.5 py-0.5 text-[10px] font-medium text-[#9A4227]">
                              Creative
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs leading-snug text-[#4A4842]">{plan.tagline}</p>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="rounded-lg bg-[#FAF9F6] p-2">
                          <div className="flex items-center gap-1 text-[11px] text-[#6E6B63]">
                            <Clock className="h-3 w-3" /> Duration
                          </div>
                          <div className="font-semibold text-[#141413]">{plan.estimated_duration}</div>
                        </div>
                        <div className="rounded-lg bg-[#FAF9F6] p-2">
                          <div className="flex items-center gap-1 text-[11px] text-[#6E6B63]">
                            <Coins className="h-3 w-3" /> Cost
                          </div>
                          <div className="font-semibold text-[#141413]">{plan.estimated_cost}</div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div>
                          <div className="font-semibold text-[#16A34A]">Pros</div>
                          <ul className="mt-0.5 list-disc pl-3.5 text-[#4A4842]">
                            {(plan.pros || []).slice(0, 2).map((p, i) => (
                              <li key={i}>{p}</li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <div className="font-semibold text-[#C96442]">Trade-offs</div>
                          <ul className="mt-0.5 list-disc pl-3.5 text-[#4A4842]">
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
                      className={`mt-3 w-full rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                        session.selected_plan_id === plan.id
                          ? "bg-[#141413] text-white hover:bg-[#2C2C2A]"
                          : "border border-[#E2DDD2] bg-[#FAF9F6] text-[#141413] hover:bg-[#F0ECE1]"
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
            <div data-gremlin-guide="specialist-briefings" className="divide-y divide-[#ECE8DF] rounded-2xl border border-[#E6E2D8] bg-white">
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
                          <span className="text-sm font-semibold text-[#141413]">
                            {res.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => setExpandedAgent(isOpen ? null : res.slug)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-medium text-[#6E6B63] hover:bg-[#FAF9F6] hover:text-[#141413]"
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

                        <p className="mt-0.5 text-xs leading-relaxed text-[#3D3C38]">
                          {res.analysis?.summary}
                        </p>

                        {isOpen && (
                          <div className="mt-2.5 grid grid-cols-1 gap-3 border-t border-[#F0ECE1] pt-2.5 text-xs md:grid-cols-3">
                            <div>
                              <span className="font-semibold text-[#141413]">Findings</span>
                              <ul className="mt-1 list-disc pl-4 text-[#4A4842]">
                                {(res.analysis?.key_findings || []).map((f, i) => (
                                  <li key={i}>{f}</li>
                                ))}
                              </ul>
                            </div>
                            <div>
                              <span className="font-semibold text-[#C96442]">Risks</span>
                              <ul className="mt-1 list-disc pl-4 text-[#4A4842]">
                                {(res.analysis?.constraints_or_risks || []).map((r, i) => (
                                  <li key={i}>{r}</li>
                                ))}
                              </ul>
                            </div>
                            <div>
                              <span className="font-semibold text-[#16A34A]">Recommendations</span>
                              <ul className="mt-1 list-disc pl-4 text-[#4A4842]">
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
            <div data-gremlin-guide="roadmap-tracker" className="rounded-2xl border border-[#141413] bg-white p-5">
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
                    <h2 className="font-serif-display text-lg font-medium text-[#141413]">
                      {session.roadmap.plan_title}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#4A4842]">
                      {session.roadmap.overview}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="h-2 w-36 overflow-hidden rounded-full bg-[#EFECE4]">
                    <div
                      className="h-full bg-[#C96442] transition-all duration-300"
                      style={{ width: `${session.roadmap_progress_pct || 0}%` }}
                    />
                  </div>
                  <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-[#141413]">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
                    {session.roadmap_progress_pct || 0}%
                  </span>
                </div>
              </div>

              {(session.roadmap.milestones || []).length > 0 && (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {session.roadmap.milestones.map((m, i) => (
                    <span
                      key={i}
                      className="rounded-full border border-[#E5E0D5] bg-[#FAF9F6] px-2.5 py-0.5 text-xs font-medium text-[#141413]"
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
                        ? "border-[#E5E0D5] bg-[#FAF9F6] opacity-75"
                        : "border-[#E5E0D5] bg-white hover:border-[#C9C2B4]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={!!task.done}
                      onChange={(e) => handleToggleTask(task.id, e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-[#C9C2B4] accent-[#141413]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`text-xs font-semibold ${
                            task.done ? "line-through text-[#8C887F]" : "text-[#141413]"
                          }`}
                        >
                          [{task.id}] {task.title}
                        </span>
                        <span className="rounded-md bg-[#FAF9F6] px-2 py-0.5 font-mono text-[10px] text-[#5C5A54]">
                          {task.phase} &bull; {task.timeframe}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[#4A4842]">{task.description}</p>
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
    default: "border-[#E2DDD2] bg-white text-[#5C5A54]",
    system_generated: "border-[#EED3C8] bg-[#FBF2EE] text-[#9A4227]",
    user: "border-[#E2DDD2] bg-[#F0ECE1] text-[#141413]",
  };
  const labels = {
    default: "Default",
    system_generated: "Hatched",
    user: "Custom",
  };
  return (
    <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${styles[source] || styles.default}`}>
      {labels[source] || source}
    </span>
  );
}
