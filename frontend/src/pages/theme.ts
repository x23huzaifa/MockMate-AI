/**
 * Phase 8 design tokens + light/dark theme system — MockMate AI.
 *
 * DARK (default verified look, slices 1+2 — do not change these values):
 *   background #0B1020, secondary background #111A32, card #17213A,
 *   primary accent #3B82F6, secondary accent #8B5CF6,
 *   primary text #FFFFFF, secondary text #AAB4C8.
 *
 * LIGHT (new spec):
 *   background #FFFFFF, secondary background #F7F7F8, sidebar #F3F4F6,
 *   primary text #171717, secondary text #6B7280, borders #E5E7EB,
 *   primary accent #2563EB, secondary accent #7C3AED.
 *
 * 2026-11-23: all tokens now follow the final logo palette (violet
 * #6A3FD6 / #B49CFF accents, orange #F58232 / peach #F7A86E second
 * accent, plum-tinted neutrals) — same values as client/src/site.css.
 *
 * 2026-11-21 (user: "dark mode pure black nahi"): the dark theme is now a
 * SOFT DARK GREY — page #202124, cards #2A2B2F, borders #3A3B40, text
 * #E8E8EA, muted #A0A1A6 — matching client/src/site.css. (The navy
 * #0B1020 values in the line above are the old palette.)
 *
 * How it works: `buildThemeStyles(theme)` returns every shared style
 * object for one theme. `ThemeProvider` (wrap the app once in main.tsx)
 * resolves the initial theme — stored choice in localStorage wins, else
 * the OS `prefers-color-scheme`, else LIGHT — persists changes, and
 * mirrors the choice to `document.documentElement[data-theme]` and the
 * body background. Pages read `useTheme()` and use `styles.*` /
 * `tokens.*`; the legacy `dark*` exports below stay available and are
 * byte-identical to the slice 1+2 dark values.
 *
 * No animations are added by this system (instant switch), so
 * `prefers-reduced-motion` needs no special handling.
 */
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { CSSProperties, ReactNode } from "react";

export const FONT =
  "'Segoe UI Variable Text', 'Segoe UI Variable', -apple-system, BlinkMacSystemFont, 'SF Pro Text', Inter, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

/** LocalStorage key for the persisted theme choice. */
export const THEME_STORAGE_KEY = "mockmate-theme";

export type ThemeName = "light" | "dark";

export interface ThemeTokens {
  bg: string;
  bgSecondary: string;
  card: string;
  /** Dark glass card fill — same colour as `card` at 72% opacity. */
  cardGlass: string;
  accent: string;
  accentSecondary: string;
  /** Link blue (dark #8FB3FF — was hard-coded in the themed pages). */
  link: string;
  /** Badge purple text (dark #C4B5FD — was hard-coded in Landing/Features). */
  badgeText: string;
  success: string;
  danger: string;
  text: string;
  textSecondary: string;
  border: string;
  borderStrong: string;
  radius: number;
  /** Batch B hero band (dark-premium / light-soft theme pair). The hero
   * band is a deliberate near-black (dark) / warm-white (light) strip so
   * the landing hero reads as a premium stage without changing the
   * verified app-wide `bg` token. */
  heroBg: string;
  heroBgSecondary: string;
  /** Hero orb gradient stops (peach core → lavender mid). */
  orbPeach: string;
  orbLavender: string;
  /** Orb glow strength (dark 0.55 — visible bloom; light 0.30 — soft wash). */
  orbGlow: number;
  /** Hero hand fills (human skin + shade; robotic plates + edge). */
  handHuman: string;
  handHumanShade: string;
  handRobot: string;
  handRobotPlate: string;
  handRobotEdge: string;
  /** Conversational shell surfaces. */
  sidebarBg: string;
  composerBg: string;
}

/** Dark-navy tokens — the verified slice 1+2 look. Keep unchanged.
 * Task 05 (M-B15): `link`/`badgeText`/`success`/`danger` replace the
 * hard-coded `#8FB3FF` / `#C4B5FD` hex that lived in the themed pages.
 * `#4F7CFF` (the light `styles.ts` accent) is intentionally NOT the dark
 * accent — dark stays the verified `#3B82F6`; the light pages keep their
 * own accent until the full theme conversion lands (out of scope here). */
export const TOKENS: ThemeTokens = {
  bg: "#1D1B24",
  bgSecondary: "#221F2A",
  card: "#26232F",
  cardGlass: "rgba(38, 35, 47, 0.9)",
  accent: "#B49CFF",
  accentSecondary: "#F7A86E",
  link: "#C4B2FF",
  badgeText: "#D3C6FF",
  success: "#4ADE80",
  danger: "#F87171",
  text: "#EFEDF5",
  textSecondary: "#AAA5BA",
  border: "#383443",
  borderStrong: "#4D4859",
  radius: 16,
  heroBg: "#1F2023",
  heroBgSecondary: "#232427",
  orbPeach: "#F2B48A",
  orbLavender: "#A78BFA",
  orbGlow: 0.55,
  handHuman: "#E8B48C",
  handHumanShade: "#C98A5E",
  handRobot: "#2A3348",
  handRobotPlate: "#3D4A66",
  handRobotEdge: "#8B5CF6",
  sidebarBg: "#1B1922",
  composerBg: "#26232F",
} as const;

/** Light tokens — new-spec palette. */
export const LIGHT_TOKENS: ThemeTokens = {
  bg: "#FCFBFD",
  bgSecondary: "#F6F4FA",
  card: "#FFFFFF",
  cardGlass: "rgba(255, 255, 255, 0.85)",
  accent: "#6A3FD6",
  accentSecondary: "#F58232",
  link: "#6A3FD6",
  badgeText: "#5B34C4",
  success: "#16A34A",
  danger: "#DC2626",
  text: "#171327",
  textSecondary: "#635D76",
  border: "#E9E5F1",
  borderStrong: "#D6D0E3",
  radius: 16,
  heroBg: "#FAFAF7",
  heroBgSecondary: "#F4F2EE",
  orbPeach: "#F6C9A0",
  orbLavender: "#C9B8F5",
  orbGlow: 0.3,
  handHuman: "#E5B58F",
  handHumanShade: "#B97F52",
  handRobot: "#E9EBF0",
  handRobotPlate: "#D5D9E2",
  handRobotEdge: "#7C3AED",
  sidebarBg: "#F6F4FA",
  composerBg: "#FFFFFF",
};

/** Every shared style object, built from one token set. */
export interface ThemeStyles {
  theme: ThemeName;
  tokens: ThemeTokens;
  pageWrap: CSSProperties;
  container: CSSProperties;
  navBar: CSSProperties;
  navLink: CSSProperties;
  navButton: CSSProperties;
  navPrimary: CSSProperties;
  navGhost: CSSProperties;
  card: CSSProperties;
  footer: CSSProperties;
  footerInner: CSSProperties;
  footerLink: CSSProperties;
  /** Batch B conversational shell + hero styles. */
  heroBand: CSSProperties;
  sidebar: CSSProperties;
  sidebarLink: CSSProperties;
  sidebarLinkActive: CSSProperties;
  composer: CSSProperties;
  pill: CSSProperties;
  input: CSSProperties;
  buttonPrimary: CSSProperties;
  buttonGhost: CSSProperties;
}

export function buildThemeStyles(theme: ThemeName): ThemeStyles {
  const t = theme === "dark" ? TOKENS : LIGHT_TOKENS;
  const dark = theme === "dark";
  const navButton: CSSProperties = {
    padding: "0.55rem 1.15rem",
    borderRadius: 10,
    fontSize: "0.9rem",
    fontWeight: 700,
    textDecoration: "none",
    fontFamily: FONT,
  };
  return {
    theme,
    tokens: t,
    pageWrap: {
      // Plain page colour (2026-11-21: the old blue/violet glow made the
      // dark grey look tinted).
      background: t.bg,
      minHeight: "100vh",
      fontFamily: FONT,
      color: t.text,
      lineHeight: 1.6,
    },
    container: {
      maxWidth: 1080,
      margin: "0 auto",
      padding: "0 1.25rem",
    },
    navBar: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      maxWidth: 1080,
      margin: "0 auto",
      padding: "1.1rem 1.25rem 0",
      gap: "1rem",
      flexWrap: "wrap",
    },
    navLink: {
      fontSize: "0.92rem",
      fontWeight: 600,
      color: t.textSecondary,
      textDecoration: "none",
      fontFamily: FONT,
      padding: "0.5rem 0.25rem",
    },
    navButton,
    navPrimary: {
      ...navButton,
      background: t.accent,
      color: "#ffffff",
    },
    navGhost: {
      ...navButton,
      background: dark ? "rgba(255, 255, 255, 0.06)" : "#FFFFFF",
      color: t.text,
      border: `1px solid ${t.borderStrong}`,
    },
    card: dark
      ? {
          background: t.cardGlass,
          border: `1px solid ${t.border}`,
          borderRadius: t.radius,
          backdropFilter: "blur(6px)",
        }
      : {
          background: t.card,
          border: `1px solid ${t.border}`,
          borderRadius: t.radius,
          boxShadow: "0 1px 3px rgba(0, 0, 0, 0.06)",
        },
    /** Batch B shell/hero surfaces. The hero band is a deliberate stage
     * (near-black dark / warm-white light) behind the landing hero art. */
    heroBand: {
      background: `linear-gradient(180deg, ${t.heroBg} 0%, ${t.heroBgSecondary} 100%)`,
      color: t.text,
      fontFamily: FONT,
    },
    sidebar: {
      background: t.sidebarBg,
      borderRight: `1px solid ${t.border}`,
      color: t.text,
      fontFamily: FONT,
    },
    sidebarLink: {
      display: "flex",
      alignItems: "center",
      gap: "0.6rem",
      padding: "0.55rem 0.75rem",
      borderRadius: 10,
      color: t.textSecondary,
      textDecoration: "none",
      fontWeight: 600,
      fontSize: "0.92rem",
      fontFamily: FONT,
    },
    sidebarLinkActive: {
      background: dark ? "rgba(255, 255, 255, 0.07)" : "rgba(0, 0, 0, 0.05)",
      color: t.text,
    },
    composer: {
      background: t.composerBg,
      border: `1px solid ${t.borderStrong}`,
      borderRadius: 24,
      fontFamily: FONT,
    },
    pill: {
      display: "inline-flex",
      alignItems: "center",
      padding: "0.3rem 0.8rem",
      borderRadius: 999,
      border: `1px solid ${t.border}`,
      background: dark ? "rgba(255, 255, 255, 0.05)" : t.bgSecondary,
      color: t.textSecondary,
      fontSize: "0.82rem",
      fontWeight: 600,
      fontFamily: FONT,
      whiteSpace: "nowrap",
    },
    input: {
      width: "100%",
      boxSizing: "border-box",
      padding: "0.65rem 0.8rem",
      fontSize: "1rem",
      borderRadius: 10,
      border: `1px solid ${t.borderStrong}`,
      background: t.card,
      color: t.text,
      fontFamily: FONT,
    },
    buttonPrimary: {
      display: "inline-block",
      background: t.accent,
      color: "#ffffff",
      border: "none",
      borderRadius: 10,
      padding: "0.65rem 1.25rem",
      fontSize: "0.95rem",
      fontWeight: 700,
      cursor: "pointer",
      textDecoration: "none",
      fontFamily: FONT,
    },
    buttonGhost: {
      display: "inline-block",
      background: "transparent",
      color: t.text,
      border: `1px solid ${t.borderStrong}`,
      borderRadius: 10,
      padding: "0.65rem 1.25rem",
      fontSize: "0.95rem",
      fontWeight: 700,
      cursor: "pointer",
      textDecoration: "none",
      fontFamily: FONT,
    },
    footer: {
      background: dark ? t.bg : t.bgSecondary,
      borderTop: `1px solid ${t.border}`,
      padding: "2rem 1.25rem 2.5rem",
      fontSize: "0.9rem",
      color: t.textSecondary,
      fontFamily: FONT,
      textAlign: "center",
      lineHeight: 2,
    },
    footerInner: {
      maxWidth: 1080,
      margin: "0 auto",
    },
    footerLink: {
      color: t.textSecondary,
      fontWeight: 600,
      textDecoration: "none",
      margin: "0 0.7rem",
      whiteSpace: "nowrap",
    },
  };
}

/**
 * Legacy dark exports (slice 1+2). Single source of truth: they are the
 * dark build, so their values are identical to the verified dark design.
 */
const darkStyles = buildThemeStyles("dark");
export const darkPageWrap = darkStyles.pageWrap;
export const darkContainer = darkStyles.container;
export const darkNavBar = darkStyles.navBar;
export const darkNavLink = darkStyles.navLink;
export const darkNavButton = darkStyles.navButton;
export const darkNavPrimary = darkStyles.navPrimary;
export const darkNavGhost = darkStyles.navGhost;
export const glassCard = darkStyles.card;
export const darkFooter = darkStyles.footer;
export const darkFooterInner = darkStyles.footerInner;
export const darkFooterLink = darkStyles.footerLink;

/** Light exports, for symmetry with the dark ones. */
const lightStyles = buildThemeStyles("light");
export const lightPageWrap = lightStyles.pageWrap;
export const lightContainer = lightStyles.container;
export const lightNavBar = lightStyles.navBar;
export const lightNavLink = lightStyles.navLink;
export const lightNavButton = lightStyles.navButton;
export const lightNavPrimary = lightStyles.navPrimary;
export const lightNavGhost = lightStyles.navGhost;
export const lightCard = lightStyles.card;
export const lightFooter = lightStyles.footer;
export const lightFooterInner = lightStyles.footerInner;
export const lightFooterLink = lightStyles.footerLink;

/**
 * Initial theme: stored choice wins; otherwise the OS
 * `prefers-color-scheme`; otherwise LIGHT (spec default). All reads are
 * guarded so a missing/blocked localStorage never throws.
 */
function resolveInitialTheme(): ThemeName {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    /* storage unavailable — fall through */
  }
  try {
    if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
      return "dark";
    }
  } catch {
    /* matchMedia unavailable — fall through */
  }
  return "light";
}

export interface ThemeContextValue {
  theme: ThemeName;
  setTheme: (theme: ThemeName) => void;
  toggleTheme: () => void;
  styles: ThemeStyles;
  tokens: ThemeTokens;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeName>(resolveInitialTheme);

  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      /* storage unavailable — theme still applies for this visit */
    }
    document.documentElement.setAttribute("data-theme", theme);
    document.body.style.background =
      theme === "dark" ? TOKENS.bg : LIGHT_TOKENS.bg;
  }, [theme]);

  const value = useMemo<ThemeContextValue>(() => {
    const styles = buildThemeStyles(theme);
    return {
      theme,
      setTheme: setThemeState,
      toggleTheme: () =>
        setThemeState((current) =>
          current === "dark" ? "light" : "dark",
        ),
      styles,
      tokens: styles.tokens,
    };
  }, [theme]);

  // No JSX here: theme.ts is a .ts file, so the provider is built with
  // createElement (identical runtime behaviour to JSX).
  return createElement(ThemeContext.Provider, { value }, children);
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used inside <ThemeProvider>");
  }
  return context;
}
