/**
 * Colour theme preference per device (localStorage), separate from Light/Advanced app mode.
 * Supports explicit Light or Dark, Live (circadian time-of-day colours), plus System (OS scheme).
 */
export type ThemePreference = "light" | "dark" | "live" | "system";
export type ResolvedTheme = "light" | "dark";
export type DayPhase = "dawn" | "morning" | "day" | "golden" | "dusk" | "night";

export const THEME_KEY = "jefecito.theme";

export interface DayPhaseInfo {
  phase: DayPhase;
  label: string;
  icon: string;
  base: ResolvedTheme;
  /** Isometric 3D office sky backdrop colour. */
  skyBg: string;
  /** Whether subtle pixel stars twinkle in the 3D office sky. */
  stars: boolean;
}

export const DAY_PHASE_INFO: Record<DayPhase, DayPhaseInfo> = {
  dawn: { phase: "dawn", label: "Dawn", icon: "🌅", base: "light", skyBg: "#F7E5DB", stars: false },
  morning: { phase: "morning", label: "Morning", icon: "🌤", base: "light", skyBg: "#E6F0FA", stars: false },
  day: { phase: "day", label: "Day", icon: "☀", base: "light", skyBg: "#EFECE5", stars: false },
  golden: { phase: "golden", label: "Golden", icon: "🌇", base: "light", skyBg: "#F5E2CB", stars: false },
  dusk: { phase: "dusk", label: "Dusk", icon: "🌆", base: "dark", skyBg: "#1A1B2E", stars: true },
  night: { phase: "night", label: "Night", icon: "🌙", base: "dark", skyBg: "#0D111C", stars: true },
};

export const THEME_OPTIONS: { key: ThemePreference; label: string; hint: string }[] = [
  { key: "light", label: "Light", hint: "Warm paper light theme" },
  { key: "dark", label: "Dark", hint: "Low-glare dark slate theme" },
  { key: "live", label: "Live (time of day)", hint: "Shifts colours automatically from dawn through golden hour to starry night" },
  { key: "system", label: "System", hint: "Follow the operating system colour scheme" },
];

/** Unknown or missing values keep the existing default: Light. */
export function parseThemePreference(raw: string | null | undefined): ThemePreference {
  if (raw === "dark" || raw === "live" || raw === "system" || raw === "light") return raw;
  return "light";
}

/** Maps a local 24-hour clock value (e.g. 19.5 for 19:30) to a circadian day phase. */
export function resolveDayPhase(hourFloat: number): DayPhase {
  const h = ((hourFloat % 24) + 24) % 24;
  if (h >= 5 && h < 8) return "dawn";
  if (h >= 8 && h < 12) return "morning";
  if (h >= 12 && h < 17) return "day";
  if (h >= 17 && h < 19.5) return "golden";
  if (h >= 19.5 && h < 21.5) return "dusk";
  return "night";
}

/** Returns the active Live day phase for the given date when in `live` mode, else null. */
export function resolveDayPhaseForPref(pref: ThemePreference, now: Date = new Date()): DayPhase | null {
  if (pref !== "live") return null;
  return resolveDayPhase(now.getHours() + now.getMinutes() / 60);
}

/** Resolves a preference against the OS dark-mode flag and local time of day. */
export function resolveTheme(pref: ThemePreference, systemDark: boolean, now: Date = new Date()): ResolvedTheme {
  if (pref === "system") return systemDark ? "dark" : "light";
  if (pref === "live") {
    const phase = resolveDayPhase(now.getHours() + now.getMinutes() / 60);
    return DAY_PHASE_INFO[phase].base;
  }
  return pref;
}

/** One-click toggle flips the currently visible light/dark theme. */
export function nextTheme(resolved: ResolvedTheme): ResolvedTheme {
  return resolved === "dark" ? "light" : "dark";
}

/** Cycles the top-bar theme switch cleanly: Light -> Dark -> Live -> Light. */
export function cycleThemePreference(pref: ThemePreference): ThemePreference {
  if (pref === "light") return "dark";
  if (pref === "dark") return "live";
  if (pref === "live") return "light";
  return "live";
}

/** Sets `data-theme`, optional `data-day-phase`, and `color-scheme` on the document root. */
export function applyTheme(
  resolved: ResolvedTheme,
  doc: Pick<Document, "documentElement"> = document,
  dayPhase: DayPhase | null = null,
): void {
  doc.documentElement.setAttribute("data-theme", resolved);
  if (dayPhase) {
    doc.documentElement.setAttribute("data-day-phase", dayPhase);
  } else {
    doc.documentElement.removeAttribute("data-day-phase");
  }
  doc.documentElement.style.colorScheme = resolved;
}
