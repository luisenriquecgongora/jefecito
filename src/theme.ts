/**
 * Colour theme preference per device (localStorage), separate from Light/Advanced app mode.
 * Supports explicit Light or Dark, plus System (tracks the OS prefers-color-scheme).
 */
export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_KEY = "jefecito.theme";

export const THEME_OPTIONS: { key: ThemePreference; label: string; hint: string }[] = [
  { key: "light", label: "Light", hint: "Warm paper light theme" },
  { key: "dark", label: "Dark", hint: "Low-glare dark slate theme" },
  { key: "system", label: "System", hint: "Follow the operating system colour scheme" },
];

/** Unknown or missing values keep the existing default: Light. */
export function parseThemePreference(raw: string | null | undefined): ThemePreference {
  if (raw === "dark" || raw === "system" || raw === "light") return raw;
  return "light";
}

/** Resolves a preference against the OS dark-mode flag. */
export function resolveTheme(pref: ThemePreference, systemDark: boolean): ResolvedTheme {
  if (pref === "system") return systemDark ? "dark" : "light";
  return pref;
}

/** One-click toggle flips the currently visible theme. */
export function nextTheme(resolved: ResolvedTheme): ResolvedTheme {
  return resolved === "dark" ? "light" : "dark";
}

/** Sets `data-theme` and `color-scheme` on the document root so CSS variables switch cleanly. */
export function applyTheme(resolved: ResolvedTheme, doc: Pick<Document, "documentElement"> = document): void {
  doc.documentElement.setAttribute("data-theme", resolved);
  doc.documentElement.style.colorScheme = resolved;
}
