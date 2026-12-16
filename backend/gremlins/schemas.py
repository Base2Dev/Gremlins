"""Pydantic schemas for Gremlins, Identifier, Agent Outputs, MCDA Ranking, and Roadmaps."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

# ---------------------------------------------------------------------------
# Gremlin Configuration & Maker Schemas
# ---------------------------------------------------------------------------


class GremlinCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=60)
    role: str = Field(..., min_length=8, max_length=400)
    description: str = Field(default="", max_length=500)
    personality_traits: list[str] = Field(default_factory=lambda: ["analytical"], min_length=1, max_length=6)
    focus_criteria: list[str] = Field(default_factory=lambda: ["feasibility"], min_length=1, max_length=6)
    extra_instructions: str = Field(default="", max_length=600)
    is_active: bool = True


class GremlinUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=60)
    role: str | None = Field(default=None, min_length=8, max_length=400)
    description: str | None = Field(default=None, max_length=500)
    personality_traits: list[str] | None = Field(default=None, min_length=1, max_length=6)
    focus_criteria: list[str] | None = Field(default=None, min_length=1, max_length=6)
    extra_instructions: str | None = Field(default=None, max_length=600)
    is_active: bool | None = None


class GremlinTestRequest(BaseModel):
    sample_goal: str = Field(
        default="I want to learn Python, build a portfolio, and become internship-ready within three months.",
        min_length=5,
        max_length=1500,
    )
    model: str | None = None


# ---------------------------------------------------------------------------
# Gremlin Identifier & Intake Schemas (Proposal Section 6.1 & 6.3)
# ---------------------------------------------------------------------------


class DefaultGremlinFlags(BaseModel):
    wallet: bool = True
    timekeeper: bool = True
    possibility: bool = True
    risk: bool = True
    resource: bool = True
    strategist: bool = True


class IdentifiedNewGremlin(BaseModel):
    name: str = Field(description="Short Gremlin display name, e.g. 'Marketing Gremlin'")
    role: str = Field(description="Focused analytical responsibility for this goal")
    personality: list[str] = Field(description="1 to 3 tone/style traits")
    focus_criteria: list[str] = Field(description="1 to 3 evaluation criteria")
    extra_instructions: str = Field(default="", description="Specific rules for this Gremlin")


class IdentifierJSON(BaseModel):
    """Exact Section 6.3 Gremlin Identifier output structure."""

    default_gremlins: DefaultGremlinFlags
    new_gremlins: list[IdentifiedNewGremlin] = Field(default_factory=list)
    reasoning: str = Field(default="", description="Brief reason for this team composition")


class ContextQuestion(BaseModel):
    id: str = Field(description="Short snake_case key, e.g. 'budget' or 'travel_timeframe'")
    question: str = Field(description="Short, clear follow-up question")
    quick_picks: list[str] = Field(
        default_factory=list,
        description="2 to 4 quick-pick answer choices",
    )
    why_it_matters: str = Field(default="", description="1-line explanation of impact on plans")
    asked_by_slug: str = Field(
        default="main",
        description="Slug of the Gremlin asking this question (e.g. 'wallet', 'timekeeper', 'possibility', 'risk', 'resource')",
    )
    asked_by_name: str = Field(
        default="Main Gremlin",
        description="Display name of the Gremlin asking this question (e.g. 'Wallet Gremlin')",
    )
    priority: Literal["essential", "helpful"] = Field(
        default="essential",
        description="'essential' when missing detail is required for strong analysis; 'helpful' for optional polish",
    )
    round: int = Field(
        default=1,
        ge=1,
        description="Back-questioning round number (1 = initial intake, 2+ = follow-up round)",
    )


class IntakeDiscoveryLLMOutput(BaseModel):
    """Structured output returned during goal intake & Gremlin back-questioning."""

    is_specific_enough: bool = Field(
        default=False,
        description="True only if the goal already includes concrete constraints (budget, timeframe, scope, preferences)",
    )
    specificity_score: int = Field(
        default=35,
        ge=0,
        le=100,
        description="0-100 score indicating how specific and complete the goal currently is",
    )
    missing_dimensions: list[str] = Field(
        default_factory=list,
        description="Key missing context dimensions (e.g. 'budget', 'timeframe', 'travelers', 'destination_style')",
    )
    readiness_summary: str = Field(
        default="",
        description="1-2 sentence explanation of whether the goal needs clarifying questions before analysis",
    )
    questions: list[ContextQuestion] = Field(
        default_factory=list,
        description="Targeted follow-up questions attributed to specific active Gremlins with quick-pick answers",
    )
    inferred_needs: list[str] = Field(
        default_factory=list,
        description="Unstated needs inferred between the lines of the goal",
    )
    assumptions: list[str] = Field(
        default_factory=list,
        description="Explicit assumptions used if details are missing",
    )
    domain_summary: str = Field(default="", description="1-2 sentence summary of the goal context")


class IntakeWithTeamLLMOutput(IntakeDiscoveryLLMOutput):
    """Combined single-call intake output: team selection + specificity + Gremlin questions."""

    default_gremlins: DefaultGremlinFlags
    new_gremlins: list[IdentifiedNewGremlin] = Field(default_factory=list)
    team_reasoning: str = Field(default="", description="Brief 1-sentence reason for this team")


class FollowUpQuestioningLLMOutput(BaseModel):
    """Structured output returned by Gremlins during follow-up back-questioning rounds."""

    is_specific_enough: bool = Field(
        default=True,
        description="True when goal plus existing answers are specific enough for high-quality analysis",
    )
    specificity_score: int = Field(
        default=75,
        ge=0,
        le=100,
        description="Updated 0-100 specificity score after evaluating user answers",
    )
    missing_dimensions: list[str] = Field(
        default_factory=list,
        description="Remaining missing dimensions, if any",
    )
    readiness_summary: str = Field(
        default="",
        description="1-2 sentence summary of readiness or remaining gaps",
    )
    follow_up_questions: list[ContextQuestion] = Field(
        default_factory=list,
        description="0 to 4 NEW non-duplicate follow-up questions attributed to specific Gremlins",
    )
    updated_assumptions: list[str] = Field(
        default_factory=list,
        description="Refined working assumptions incorporating answered context",
    )
    inferred_needs: list[str] = Field(
        default_factory=list,
        description="Refined inferred needs",
    )


# ---------------------------------------------------------------------------
# Specialist Gremlin Execution & Plan Synthesis Schemas
# ---------------------------------------------------------------------------


class PlanCriterionScores(BaseModel):
    expected_results: float = Field(ge=0, le=10, description="0-10 score for expected outcome quality")
    time_fit: float = Field(ge=0, le=10, description="0-10 score for schedule/deadline fit")
    cost_efficiency: float = Field(ge=0, le=10, description="0-10 score for budget efficiency (10=very affordable)")
    feasibility: float = Field(ge=0, le=10, description="0-10 score for practical feasibility")
    resources_fit: float = Field(ge=0, le=10, description="0-10 score for resource/skill availability")
    risk_safety: float = Field(ge=0, le=10, description="0-10 score for low risk (10=safest)")


class GremlinAnalysisResult(BaseModel):
    """Compact structured output every Gremlin sends to the Coordinator."""

    summary: str = Field(description="1 short sentence summary (max 20 words)")
    key_findings: list[str] = Field(description="2 to 3 crisp findings (max 12 words each)")
    constraints_or_risks: list[str] = Field(description="1 to 2 key constraints or risks (max 12 words each)")
    recommendations: list[str] = Field(description="1 to 2 actionable recommendations (max 12 words each)")
    proposed_approaches: list[str] = Field(
        default_factory=list,
        description="2 to 3 distinct options/places/paths (required for Possibility Gremlin)",
    )
    assumptions_used: list[str] = Field(default_factory=list)
    criteria_emphasis: list[str] = Field(
        default_factory=list,
        description="Short notes on focus criteria",
    )
    confidence: float = Field(ge=0.0, le=1.0, default=0.8)


class GremlinPanelItem(BaseModel):
    slug: str
    name: str
    analysis: GremlinAnalysisResult


class MultiGremlinPanelOutput(BaseModel):
    """Structured multi-agent panel output producing independent analyses for each active Gremlin."""

    results: list[GremlinPanelItem]


class RecommendedResource(BaseModel):
    title: str = Field(description="Resource title (book, article, tutorial, or guide)")
    kind: Literal["article", "book", "tutorial", "course", "guide", "place_info"] = "article"
    url: str = Field(description="Direct working https URL")
    note: str = Field(default="", description="1-line reason why this resource helps")


class SynthesizedPlanLLM(BaseModel):
    id: str = Field(description="plan_a, plan_b, plan_c")
    title: str = Field(description="Short specific option title matching the user's exact goal")
    tagline: str = Field(description="1 crisp sentence (max 15 words)")
    destination_or_focus: str = Field(
        default="",
        description="For travel: 'Place, City/Region'. For other goals: specific track or focus area",
    )
    distance_or_effort: str = Field(
        default="",
        description="For travel: distance from user's given origin (or 'Depends on departure city' if origin unknown). For other goals: weekly time effort",
    )
    timeline_verdict: str = Field(
        default="",
        description="Short Yes/No timeline answer based on user's timeframe",
    )
    is_non_obvious: bool = Field(default=False, description="True if this is a creative/less-obvious option")
    approach_steps: list[str] = Field(description="3 to 4 brief high-level steps")
    estimated_duration: str = Field(description="Concise duration estimate")
    estimated_cost: str = Field(description="Concise cost estimate")
    pros: list[str] = Field(description="2 short pros")
    cons: list[str] = Field(description="1 to 2 short trade-offs")
    people_feedback: list[str] = Field(
        default_factory=list,
        description="2 to 3 concise real-world praise/caution points for this specific option",
    )
    search_query_place: str = Field(
        default="",
        description="ONLY if goal_category is 'travel': canonical place name for photo lookup; otherwise empty string ''",
    )
    resource_queries: list[str] = Field(
        default_factory=list,
        description="For non-travel goals: 1-2 exact topic search keywords for books/articles matching the user's chosen topic",
    )
    recommended_resources: list[RecommendedResource] = Field(
        default_factory=list,
        description="1 to 3 real articles, books, tutorials, or guides for this exact topic",
    )
    agent_citations: list[str] = Field(
        description="1 to 2 brief notes on how Gremlins judged this option"
    )
    scores: PlanCriterionScores
    rank_explanation: str = Field(description="1 short sentence explaining the score")


class PlanSynthesisLLMOutput(BaseModel):
    goal_category: Literal["travel", "learning", "project", "local", "general"] = Field(
        default="general",
        description="'travel' for trips/places, 'local' for nearby restaurants/delivery/cafes/local spots, 'learning' for study/coding/skills, 'project' for builds/business, else 'general'",
    )
    plans: list[SynthesizedPlanLLM] = Field(min_length=3, max_length=4)
    coordinator_note: str = Field(default="", description="1 short sentence coordinator summary")


# ---------------------------------------------------------------------------
# Roadmap Schemas (Proposal Section 7)
# ---------------------------------------------------------------------------


class RoadmapTaskLLM(BaseModel):
    id: str = Field(description="Unique task id like t1, t2")
    title: str
    phase: str
    timeframe: str = Field(description="e.g. 'Week 1-2'")
    description: str = Field(description="1 crisp actionable sentence")
    dependencies: list[str] = Field(default_factory=list, description="Task IDs that must finish first")
    needed_resources: list[str] = Field(default_factory=list)
    expected_outcome: str


class RoadmapLLMOutput(BaseModel):
    plan_title: str
    overview: str = Field(description="1-2 short sentences")
    milestones: list[str] = Field(description="3 to 4 short milestones")
    recommended_resources: list[RecommendedResource] = Field(
        default_factory=list,
        description="2 to 4 direct articles, books, tutorials, or guides for executing this roadmap",
    )
    tasks: list[RoadmapTaskLLM] = Field(min_length=5, max_length=10)


# ---------------------------------------------------------------------------
# API Request / Response Payloads
# ---------------------------------------------------------------------------


class SessionIntakeRequest(BaseModel):
    goal_text: str = Field(..., min_length=3, max_length=2000)
    model: str | None = None


class TeamMemberSelection(BaseModel):
    gremlin_id: str | None = None
    slug: str
    name: str
    role: str
    personality_traits: list[str] = Field(default_factory=lambda: ["analytical"])
    focus_criteria: list[str] = Field(default_factory=lambda: ["feasibility"])
    extra_instructions: str = ""
    source: Literal["default", "system_generated", "user"] = "default"
    enabled: bool = True
    save_to_library: bool = False


class SessionUpdateSetupRequest(BaseModel):
    context_answers: dict[str, Any] = Field(default_factory=dict)
    assumptions: list[str] = Field(default_factory=list)
    team: list[TeamMemberSelection] = Field(default_factory=list)


class FollowUpQuestionsRequest(BaseModel):
    context_answers: dict[str, Any] = Field(default_factory=dict)
    assumptions: list[str] = Field(default_factory=list)
    team: list[TeamMemberSelection] | None = None
    target_gremlin_slugs: list[str] | None = None
    mode: Literal["llm", "branch_check"] = Field(
        default="llm",
        description="'branch_check' runs instant conditional branch checks only; 'llm' evaluates deeper follow-ups",
    )


class MCDAWeightsRequest(BaseModel):
    expected_results: float = Field(default=0.25, ge=0.0, le=1.0)
    time_fit: float = Field(default=0.18, ge=0.0, le=1.0)
    cost_efficiency: float = Field(default=0.15, ge=0.0, le=1.0)
    feasibility: float = Field(default=0.18, ge=0.0, le=1.0)
    resources_fit: float = Field(default=0.12, ge=0.0, le=1.0)
    risk_safety: float = Field(default=0.12, ge=0.0, le=1.0)


class RoadmapGenerateRequest(BaseModel):
    plan_id: str


class SessionRenameRequest(BaseModel):
    goal_text: str = Field(..., min_length=1, max_length=2000)


class TaskToggleRequest(BaseModel):
    done: bool
