"use client";
import { useEffect, useRef, useState } from "react";

export const THEME_KEY = "solbuddy:theme";
type Theme = "dark" | "light";
const THEME_COLOR: Record<Theme, string> = { dark: "#060a16", light: "#eef3fa" };

/**
 * Dark / light switch. The button is a tiny horizon: the current body (moon = dark, sun = light) sets below
 * the edge and the other one rises. The hero scene plays the same sunset / moonrise (see globals.css).
 * The choice is remembered on this device; the inline script in layout.tsx applies it before first paint.
 */
export default function ThemeToggle() {
  const [theme, setTheme] = useState<Theme | null>(null);
  const timer = useRef<number>(0);

  useEffect(() => {
    const t: Theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[t]);
    setTheme(t);
  }, []);

  const flip = () => {
    const root = document.documentElement;
    const next: Theme = root.dataset.theme === "light" ? "dark" : "light";
    root.classList.add("theme-anim");
    root.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch {}
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[next]);
    setTheme(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => root.classList.remove("theme-anim"), 2300);
  };

  const label = theme === "light" ? "Switch to dark mode" : theme === "dark" ? "Switch to light mode" : "Switch light or dark mode";
  return (
    <button type="button" className="theme-toggle" onClick={flip} aria-label={label} title={label}>
      <svg className="tt-sun" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <circle cx="12" cy="12" r="4.6" fill="currentColor" />
        <g stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" />
        </g>
      </svg>
      <svg className="tt-moon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <path d="M20.2 14.6A8.4 8.4 0 0 1 9.4 3.8a8.4 8.4 0 1 0 10.8 10.8Z" fill="currentColor" />
      </svg>
      <span className="tt-horizon" aria-hidden="true" />
    </button>
  );
}
