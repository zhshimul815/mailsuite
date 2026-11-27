"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";

/**
 * Minimal theme provider (light / dark / system) — replaces next-themes,
 * whose bundled inline script breaks under Turbopack (`__name is not
 * defined`). The boot script below is a plain string: it is never
 * transformed, and it runs before first paint to avoid a theme flash.
 */
const BOOT_SCRIPT = `(function(){try{var t=localStorage.getItem("theme")||"system";var d=t==="dark"||(t==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);document.documentElement.style.colorScheme=d?"dark":"light";}catch(e){}})();`;

type Theme = "light" | "dark" | "system";

const ThemeCtx = createContext<{ theme: Theme; resolvedTheme: "light" | "dark"; setTheme: (t: Theme) => void }>({
  theme: "system",
  resolvedTheme: "light",
  setTheme: () => {},
});

export function useTheme() {
  return useContext(ThemeCtx);
}

function resolve(t: Theme): "light" | "dark" {
  if (t === "dark") return "dark";
  if (t === "light") return "light";
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ThemeProvider({ children, defaultTheme = "system" }: { children: React.ReactNode; defaultTheme?: Theme }) {
  const [theme, setThemeState] = useState<Theme>(defaultTheme);
  const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">("light");

  const apply = useCallback((t: Theme) => {
    const r = resolve(t);
    setResolvedTheme(r);
    document.documentElement.classList.toggle("dark", r === "dark");
    document.documentElement.style.colorScheme = r;
  }, []);

  useEffect(() => {
    const stored = (localStorage.getItem("theme") as Theme | null) ?? defaultTheme;
    setThemeState(stored);
    apply(stored);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => { if ((localStorage.getItem("theme") ?? "system") === "system") apply("system"); };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [apply, defaultTheme]);

  const setTheme = useCallback((t: Theme) => {
    setThemeState(t);
    try { localStorage.setItem("theme", t); } catch { /* private mode */ }
    apply(t);
  }, [apply]);

  return (
    <ThemeCtx.Provider value={{ theme, resolvedTheme, setTheme }}>
      <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
      {children}
    </ThemeCtx.Provider>
  );
}
