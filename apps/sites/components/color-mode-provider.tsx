"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import {
  COLOR_MODE_LOCK_ATTRIBUTE,
  COLOR_MODE_STORAGE_KEY,
  isColorMode,
  type ColorMode,
} from "@/lib/color-mode";

type ColorModeContextValue = {
  mode: ColorMode;
  resolved: "light" | "dark";
  setMode: (mode: ColorMode) => void;
};

const ColorModeContext = createContext<ColorModeContextValue | null>(null);

function resolve(mode: ColorMode, prefersDark: boolean): "light" | "dark" {
  if (mode === "system") return prefersDark ? "dark" : "light";
  return mode;
}

export function ColorModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ColorMode>("system");
  const [resolved, setResolved] = useState<"light" | "dark">("light");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem(COLOR_MODE_STORAGE_KEY);
    if (isColorMode(stored)) setModeState(stored);
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      // Pages such as the embedded chat lock themselves to light mode.
      if (
        document.documentElement.getAttribute(COLOR_MODE_LOCK_ATTRIBUTE) === "light"
      ) {
        setResolved("light");
        document.documentElement.classList.remove("dark");
        return;
      }
      const next = resolve(mode, media.matches);
      setResolved(next);
      document.documentElement.classList.toggle("dark", next === "dark");
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [mode, ready]);

  // Stored only when the visitor picks a mode, so nothing is written to
  // the device before they act (no consent needed, docs/cookie-consent.md §7.2).
  const setMode = useCallback((next: ColorMode) => {
    setModeState(next);
    try {
      localStorage.setItem(COLOR_MODE_STORAGE_KEY, next);
    } catch {
      // Storage blocked: the choice lasts for this page view.
    }
  }, []);

  return (
    <ColorModeContext.Provider value={{ mode, resolved, setMode }}>
      {children}
    </ColorModeContext.Provider>
  );
}

export function useColorMode(): ColorModeContextValue {
  const context = useContext(ColorModeContext);
  if (!context) {
    throw new Error("useColorMode must be used under ColorModeProvider");
  }
  return context;
}
