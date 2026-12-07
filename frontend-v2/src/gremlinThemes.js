/** Visual identity, video asset paths, and interactive quips for Gremlins (Warm Stone & Ink tokens). */

export const GREMLIN_ASSETS = {
  coordinator: {
    video: "/gremlins/coordinator.webm",
    poster: "/gremlins/coordinator-poster.webp",
  },
  wallet: {
    video: "/gremlins/wallet.webm",
    poster: "/gremlins/wallet-poster.webp",
  },
  timekeeper: {
    video: "/gremlins/timekeeper.webm",
    poster: "/gremlins/timekeeper-poster.webp",
  },
  possibility: {
    video: "/gremlins/possibility.webm",
    poster: "/gremlins/possibility-poster.webp",
  },
  risk: {
    video: "/gremlins/risk.webm",
    poster: "/gremlins/risk-poster.webp",
  },
  resource: {
    video: "/gremlins/resource.webm",
    poster: "/gremlins/resource-poster.webp",
  },
  strategist: {
    video: "/gremlins/strategist.webm",
    poster: "/gremlins/strategist-poster.webp",
  },
  custom: {
    video: "/gremlins/custom.webm",
    poster: "/gremlins/custom-poster.webp",
  },
  hatching: {
    video: "/gremlins/hatching.webm",
    poster: "/gremlins/hatching-poster.webp",
  },
};

export const GREMLIN_META = {
  wallet: {
    label: "Cost & Budget",
    actionLabel: "Counting cash & spotting hidden fees",
    badgeClass: "bg-[#F3F1EB] text-[#3D3C38] border-[#E2DDD2]",
    cardAccentClass: "border-[#E5E0D5]",
    quips: [
      "Wait — is there a free tier for that?",
      "Counted every coin. Watch those recurring fees!",
      "I spotted a $0 substitute that works just as well.",
      "Keeping your budget tight and ROI high!",
    ],
  },
  timekeeper: {
    label: "Schedule & Pacing",
    actionLabel: "Checking deadlines & weekly hours",
    badgeClass: "bg-[#F3F1EB] text-[#3D3C38] border-[#E2DDD2]",
    cardAccentClass: "border-[#E5E0D5]",
    quips: [
      "Tick-tock! Let's budget realistic weekly hours.",
      "No cramming — steady time-boxed sprints win.",
      "Checking if that deadline gives breathing room.",
      "Patting the clock — pacing looks solid!",
    ],
  },
  possibility: {
    label: "Creative Options",
    actionLabel: "Lighting new paths & fresh angles",
    badgeClass: "bg-[#F3F1EB] text-[#3D3C38] border-[#E2DDD2]",
    cardAccentClass: "border-[#E5E0D5]",
    quips: [
      "Ooh! What if we tried a less obvious trail?",
      "Three genuinely distinct routes coming up!",
      "My lantern found a creative shortcut!",
      "Don't settle for the first path you see.",
    ],
  },
  risk: {
    label: "Risk & Pre-Mortem",
    actionLabel: "Scanning blockers & warning signs",
    badgeClass: "bg-[#FBF2EE] text-[#9A4227] border-[#EED3C8]",
    cardAccentClass: "border-[#E5E0D5]",
    quips: [
      "Hold on — what breaks in week three?",
      "Hard hat on! Let's spot failure points early.",
      "Pack a mitigation step before you start.",
      "Checking left and right for hidden blockers!",
    ],
  },
  resource: {
    label: "Tools & Skills",
    actionLabel: "Unpacking tools, guides & skills",
    badgeClass: "bg-[#F3F1EB] text-[#3D3C38] border-[#E2DDD2]",
    cardAccentClass: "border-[#E5E0D5]",
    quips: [
      "Digging through the pack for what you need!",
      "Must-haves first, nice-to-haves later.",
      "Let's flag any prerequisite skills right now.",
      "Pencils, wrenches, and learning guides ready!",
    ],
  },
  strategist: {
    label: "Trade-off Synthesis",
    actionLabel: "Plotting the winning move",
    badgeClass: "bg-[#F3F1EB] text-[#3D3C38] border-[#E2DDD2]",
    cardAccentClass: "border-[#E5E0D5]",
    quips: [
      "Moving the knight — leverage beats raw hours.",
      "Comparing trade-offs across every candidate plan.",
      "Coherence + impact makes the strongest opening.",
      "Every move counts. Here's the sharpest path!",
    ],
  },
  coordinator: {
    label: "Squad Chief",
    actionLabel: "Clarifying context & rallying specialists",
    badgeClass: "bg-[#F3F1EB] text-[#3D3C38] border-[#E2DDD2]",
    cardAccentClass: "border-[#E5E0D5]",
    quips: [
      "Tell me your goal — I'll summon only who we need!",
      "Quick questions save hours of guesswork.",
      "Baton ready! Confirm the squad to begin.",
    ],
  },
  hatching: {
    label: "Auto-Created",
    actionLabel: "Hatching a goal-specific specialist",
    badgeClass: "bg-[#FBF2EE] text-[#9A4227] border-[#EED3C8]",
    cardAccentClass: "border-[#EED3C8]",
    quips: [
      "Freshly hatched just for this goal!",
      "Shell cracked — ready to join the squad!",
      "Save me to your library if you want me again!",
    ],
  },
  custom: {
    label: "Custom Specialist",
    actionLabel: "Applying your custom rules",
    badgeClass: "bg-[#F3F1EB] text-[#3D3C38] border-[#E2DDD2]",
    cardAccentClass: "border-[#E5E0D5]",
    quips: [
      "Custom wand charged and ready!",
      "Checking your goal with your custom criteria.",
      "Sparkles ready — let's analyze!",
    ],
  },
};

export function resolveGremlinTheme(gremlinOrSlug) {
  const isObj = typeof gremlinOrSlug === "object" && gremlinOrSlug !== null;
  const slug = isObj
    ? (gremlinOrSlug.slug || gremlinOrSlug.name || "").toLowerCase()
    : String(gremlinOrSlug || "").toLowerCase();
  const source = isObj ? gremlinOrSlug.source : null;

  for (const key of ["wallet", "timekeeper", "possibility", "risk", "resource", "strategist", "coordinator"]) {
    if (slug === key || slug.includes(key)) {
      return {
        kind: key,
        assetKey: key,
        ...GREMLIN_META[key],
        assets: GREMLIN_ASSETS[key],
      };
    }
  }

  if (source === "system_generated" || slug === "hatching") {
    return {
      kind: "hatching",
      assetKey: "hatching",
      ...GREMLIN_META.hatching,
      assets: GREMLIN_ASSETS.hatching,
    };
  }

  return {
    kind: "custom",
    assetKey: "custom",
    ...GREMLIN_META.custom,
    assets: GREMLIN_ASSETS.custom,
  };
}
