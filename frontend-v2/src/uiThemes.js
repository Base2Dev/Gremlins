export const THEME_STORAGE_KEY = "gremlin_studio_theme_v2";

export const UI_THEMES = [
  {
    id: "sage",
    name: "Sage Air",
    mode: "light",
    swatches: ["#F6F9F7", "#168045", "#111C15"],
  },
  {
    id: "slate",
    name: "Pure Slate",
    mode: "light",
    swatches: ["#F8FAFC", "#3B5BDB", "#0F172A"],
  },
  {
    id: "obsidian",
    name: "Obsidian",
    mode: "dark",
    swatches: ["#0D1117", "#22C55E", "#161B22"],
  },
  {
    id: "frost",
    name: "Nordic Teal",
    mode: "light",
    swatches: ["#F2F6F8", "#0F766E", "#0F1E26"],
  },
  {
    id: "dusk",
    name: "Carbon Dusk",
    mode: "dark",
    swatches: ["#131316", "#6366F1", "#1C1C21"],
  },
];

export function getInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && UI_THEMES.some((t) => t.id === saved)) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return "sage";
}
