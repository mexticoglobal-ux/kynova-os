// KYNOVA has two themes, Obsidian Gold and Ivory Champagne. They share one set of design tokens (app/globals.css): switching a theme only
// changes `data-theme` on <html>, never a component.
export const THEMES = ["nova-dark", "nova-light"] as const;
export type Theme = (typeof THEMES)[number];

// Obsidian Gold is the default brand theme; Ivory Champagne is its warm light companion.
export const DEFAULT_THEME: Theme = "nova-dark";

export const THEME_LABEL: Record<Theme, string> = {
  "nova-dark": "Obsidian Gold",
  "nova-light": "Ivory Champagne",
};
/** The color of the browser bar and of the installed app's frame for each theme (the canvas token of each theme). */
export const THEME_COLOR: Record<Theme, string> = {
  "nova-dark": "#0E0D0A",
  "nova-light": "#F8F5ED",
};

export const THEME_STORAGE_KEY = "kynova_theme";
export const isTheme = (value: unknown): value is Theme =>
  typeof value === "string" && (THEMES as readonly string[]).includes(value);

// Runs before the first paint (inline in <head>), so a returning visitor never sees the wrong theme flash. Storage can be blocked: it fails closed.
export const THEME_INIT_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(t===${JSON.stringify(THEMES[0])}||t===${JSON.stringify(THEMES[1])})document.documentElement.setAttribute("data-theme",t)}catch(e){}`;

export function readStoredTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isTheme(value) ? value : null;
  } catch {
    return null;
  }
}

/** Applies a theme to the document (and the browser bar color) and remembers it; storage that is blocked is ignored. */
export function applyTheme(theme: Theme, remember = true): void {
  document.documentElement.setAttribute("data-theme", theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
  if (!remember) return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // private window or blocked storage: the theme still applies to this visit
  }
}
