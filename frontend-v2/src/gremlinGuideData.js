/** Contextual explanations, mini-tutorials, and tips for every Gremlin drop zone. */

export const GUIDE_ZONES = {
  // -------------------------------------------------------------------------
  // Sidebar & Navigation (App.jsx)
  // -------------------------------------------------------------------------
  "sidebar-new-goal": {
    title: "Start a New Goal",
    badge: "Navigation",
    summary:
      "Opens a clean goal composer without deleting or overwriting any of your saved sessions.",
    steps: [
      "Click New goal in the left sidebar anytime.",
      "Type a rough goal or pick a starter chip.",
      "Press Enter and only the relevant specialist Gremlins will appear.",
    ],
    tips: [
      "All previous runs remain saved safely under Recents in the sidebar.",
    ],
  },
  "sidebar-maker": {
    title: "Gremlin Maker",
    badge: "Custom Specialists",
    summary:
      "Create your own reusable specialist Gremlins with custom analytical roles, personality traits, and judging criteria.",
    steps: [
      "Open Gremlin Maker from the left sidebar.",
      "Define Name, Analytical Role, Traits, and Focus Criteria.",
      "Run a Sandbox Test before saving it for future goals.",
    ],
    tips: [
      "Every custom Gremlin passes Guardrail Middleware live as you type.",
    ],
  },
  "sidebar-audit": {
    title: "Audit & API",
    badge: "Observability",
    summary:
      "Inspect every step behind the scenes: HTTP correlation IDs, Guardrail checks, local Ollama vs Gemini fallback routing, and MCDA scores.",
    steps: [
      "Click Audit & API in the left sidebar to view the trace timeline.",
      "Filter by stage (identifier, guardrail, agent_execution, mcda_ranking).",
      "Expand JSON on any row or send a direct raw API test prompt.",
    ],
    tips: [
      "Useful for verifying latency, token counts, and fallback triggers.",
    ],
  },
  "sidebar-recents": {
    title: "Recent Goal Sessions",
    badge: "Saved History",
    summary:
      "All your goal planning sessions are saved to the database so you can jump back into any plan or roadmap.",
    steps: [
      "Click any goal under Recents in the left sidebar.",
      "Reload its Gremlins, ranked plans, and interactive roadmap instantly.",
    ],
    tips: [
      "You can re-tune MCDA weights or check off tasks on any saved session.",
    ],
  },
  "theme-switcher": {
    title: "UI Theme Switcher",
    badge: "Appearance",
    summary:
      "Switch between 5 clean light and dark themes — Sage Air, Pure Slate, Obsidian, Nordic Teal, and Carbon Dusk.",
    steps: [
      "Click the theme pill in the top-right corner.",
      "Pick any light or dark palette to match your workspace.",
    ],
    tips: [
      "Your chosen theme is saved automatically across reloads.",
    ],
  },
  "sidebar-status": {
    title: "Backend & Model Status",
    badge: "Health",
    summary:
      "Shows the active primary Gemini model, whether the FastAPI backend is reachable, and a Sync button to refresh data.",
    steps: [
      "Green dot means the FastAPI backend is online and ready.",
      "Click the Sync icon to refresh Gremlins, sessions, and traces.",
    ],
    tips: [
      "Fallback providers (if configured) appear at the top right.",
    ],
  },

  // -------------------------------------------------------------------------
  // Goal Workshop — New Chat (GoalPlanner.jsx)
  // -------------------------------------------------------------------------
  "goal-composer": {
    title: "Goal Prompt Composer",
    badge: "Step 1 • Intake",
    summary:
      "Write what you want to achieve in plain language. You don't need prompt engineering — the Coordinator routes specialists and clarifies missing details automatically.",
    steps: [
      "Type your goal (short or detailed).",
      "Press Enter (or click the send button) to start.",
      "Specialist Gremlins stay tucked away until your goal is submitted.",
    ],
    tips: [
      "Use Shift + Enter to add a line break without submitting.",
    ],
  },
  "starter-prompts": {
    title: "Quick Starter Examples",
    badge: "Try It Out",
    summary:
      "Click any example chip to fill the composer with a realistic sample goal so you can watch the Gremlin squad in action.",
    steps: [
      "Click an example pill to populate the composer.",
      "Tweak the text if you like, then press Enter.",
    ],
    tips: [
      "Try 'Small shop on a budget' to see Wallet and Risk Gremlins fire up!",
    ],
  },

  // -------------------------------------------------------------------------
  // Goal Workshop — Active Session (GoalPlanner.jsx)
  // -------------------------------------------------------------------------
  "goal-header": {
    title: "Active Goal Summary",
    badge: "Coordinator Brief",
    summary:
      "Displays your current goal alongside the Coordinator's domain summary and team reasoning.",
    steps: [
      "Once plans are generated, click 'Edit squad & context' on the right to reopen your Gremlin team or adjust answers.",
    ],
    tips: [
      "Changing answers or Gremlins lets you re-run and compare updated plans.",
    ],
  },
  "summoned-squad": {
    title: "Summoned Specialist Gremlins",
    badge: "Step 2 • Team Review",
    summary:
      "The Gremlin Identifier chose only the specialists this goal needs — Wallet checks cost, Timekeeper checks pacing, Risk spots blockers, and so on.",
    steps: [
      "Hover any Gremlin to watch its animation loop, or click it for a quip.",
      "Hover a card and click × to bench it, or open + Standby to summon extras.",
      "Click 'Confirm & Unleash' to run all active Gremlins in parallel.",
    ],
    tips: [
      "Gold hatching eggs are brand-new specialists auto-created for your specific goal.",
      "Up to 8 Gremlins can run concurrently (enforced by Guardrail Middleware).",
    ],
  },
  "context-panel": {
    title: "Quick Questions & Assumptions",
    badge: "Optional Context",
    summary:
      "Eliminates guesswork without forcing long forms. Quick answers steer every Gremlin's analysis, while visible assumptions stay transparent.",
    steps: [
      "Click a quick-pick pill — it automatically advances to the next question.",
      "Switch to the Assumptions tab to add or remove default assumptions.",
      "Skip any question you want and hit Confirm & Unleash anytime.",
    ],
    tips: [
      "Use the numbered dots (1, 2, 3...) to jump back to any question.",
    ],
  },
  "results-tabs": {
    title: "Results Workspace Switcher",
    badge: "Output Views",
    summary:
      "Switch cleanly between the 3 Ranked Plans, individual Gremlin Briefings, and your generated Roadmap without endless scrolling.",
    steps: [
      "Ranked Plans compares all 3 synthesized strategies side-by-side.",
      "Gremlin Briefings shows each specialist's findings and risks.",
      "Roadmap tracks your step-by-step execution checklist.",
    ],
    tips: [
      "Choosing a plan automatically switches you into the Roadmap tab.",
    ],
  },
  "mcda-controls": {
    title: "MCDA Priorities & TOPSIS",
    badge: "Live Re-Ranking",
    summary:
      "Adjust how much you care about Cost, Time, Results, Risk, Feasibility, or Resources. Plans re-rank instantly using NumPy MCDA + TOPSIS verification.",
    steps: [
      "Click 'Tune priorities' to open the 6 criterion sliders.",
      "Drag any slider — scores and #1/#2/#3 order update live with zero extra LLM calls.",
      "Watch the TOPSIS badge to confirm if TOPSIS agrees with the #1 pick.",
    ],
    tips: [
      "Increase 'Cost Efficiency' if budget matters most, or 'Time Fit' for tight deadlines.",
    ],
  },
  "ranked-plans": {
    title: "Ranked Candidate Plans",
    badge: "Decision Options",
    summary:
      "Three genuinely distinct strategies synthesized from every Gremlin's parallel analysis — including at least one creative non-obvious path.",
    steps: [
      "Compare Duration, Cost, Pros, and Trade-offs across all 3 plans.",
      "Click 'Choose Plan & Build Roadmap' on the plan that fits you best.",
    ],
    tips: [
      "Plans marked 'Creative' come from Possibility Gremlin's divergent thinking.",
    ],
  },
  "specialist-briefings": {
    title: "Individual Gremlin Briefings",
    badge: "Agent Evidence",
    summary:
      "Read the focused perspective each specialist contributed before plans were synthesized.",
    steps: [
      "Scan each Gremlin's 2-sentence executive summary.",
      "Click 'Details' on any Gremlin to inspect Key Findings, Risks, and Recommendations.",
    ],
    tips: [
      "Clicking Details also plays that Gremlin's active animation loop.",
    ],
  },
  "roadmap-tracker": {
    title: "Interactive Execution Roadmap",
    badge: "Progress Tracker",
    summary:
      "A dependency-aware action checklist generated from your chosen plan, with milestones and live progress persistence.",
    steps: [
      "Check off tasks as you complete them — progress saves automatically.",
      "Check dependencies and phase timeframes so you tackle tasks in order.",
    ],
    tips: [
      "Hit 100% completion to make Strategist Gremlin celebrate!",
    ],
  },

  // -------------------------------------------------------------------------
  // Gremlin Maker (GremlinMaker.jsx)
  // -------------------------------------------------------------------------
  "maker-preview": {
    title: "Live Custom Gremlin Preview",
    badge: "Gremlin Maker",
    summary:
      "Shows the animated White Wand Gremlin representing your custom specialist, updating its focus tags and active/sleeping state in real time.",
    steps: [
      "Hover or click the preview Gremlin to test its interactive bounce.",
      "Click Disable on any saved Gremlin to put it in standby.",
    ],
    tips: [
      "Custom Gremlins can be summoned into any goal from the Standby drawer.",
    ],
  },
  "maker-form": {
    title: "Custom Gremlin Builder",
    badge: "Guardrail-Protected",
    summary:
      "Define a brand-new specialist's Name, Analytical Role, Personality Traits (tone), and Focus Criteria (what it judges plans on).",
    steps: [
      "Enter a clear name like 'Study Gremlin' and describe its analytical role.",
      "Pick up to 6 personality traits and 6 focus criteria.",
      "Watch the Guardrail Middleware badge turn green before saving.",
    ],
    tips: [
      "Default Gremlins have locked roles so core checks stay reliable, while you can still edit their traits and extra rules.",
    ],
  },
  "maker-library": {
    title: "Gremlin Specialist Library",
    badge: "Reusable Roster",
    summary:
      "Manage both your custom-made Gremlins and the 6 default specialists. Toggle availability, edit rules, or launch single-agent tests.",
    steps: [
      "Click Test on any Gremlin to run it in isolation against the Sandbox Goal below.",
      "Click Edit to tweak traits or extra instructions.",
    ],
    tips: [
      "Disabling a default Gremlin excludes it from future goal teams until re-enabled.",
    ],
  },
  "maker-sandbox": {
    title: "Single-Gremlin Sandbox Tester",
    badge: "Isolated Test",
    summary:
      "Tests one Gremlin alone against a sample goal so you can verify its output quality and latency before using it on a team.",
    steps: [
      "Enter or edit any sample goal here.",
      "Click 'Test' on any Gremlin card above to see its structured output right below.",
    ],
    tips: [
      "Great for tuning extra instructions on new custom Gremlins.",
    ],
  },

  // -------------------------------------------------------------------------
  // Middleware & API Inspector (MiddlewareInspector.jsx)
  // -------------------------------------------------------------------------
  "inspector-traces": {
    title: "Middleware & Multi-Agent Audit Trail",
    badge: "Pipeline Telemetry",
    summary:
      "Every API request, guardrail check, identifier routing decision, parallel agent call, and MCDA ranking is recorded with latency and status.",
    steps: [
      "Use the stage dropdown to isolate specific middleware stages.",
      "Click JSON on any trace row to inspect its full structured metadata.",
    ],
    tips: [
      "Look for 'fallback' status on identifier traces if local Ollama wasn't running.",
    ],
  },
  "inspector-ask": {
    title: "Direct Gemini API Ping",
    badge: "Diagnostics",
    summary:
      "Sends a raw prompt straight through POST /api/ask to verify API connectivity, latency, and primary/fallback model responses.",
    steps: [
      "Type any test prompt and click Send Raw Request.",
      "Compare exact request_sent and response_received JSON side-by-side.",
    ],
    tips: [
      "Every raw ping is also logged into the Audit Trail above.",
    ],
  },
};

