"use client";
import { useEffect, useRef, useState } from "react";

const KEY = "solbuddy:snow";

/**
 * Gentle snowfall over the whole site. One canvas, ~1 draw per frame, paused when the tab is hidden.
 * Off for people who prefer reduced motion, and switchable with the ❄ button (remembered on this device).
 */
export default function Snowfall() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [on, setOn] = useState<boolean | null>(null);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const saved = localStorage.getItem(KEY);
    setOn(saved ? saved === "on" : !reduce);
  }, []);

  useEffect(() => {
    if (!on) return;
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    let w = 0, h = 0, raf = 0, last = performance.now();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    type Flake = { x: number; y: number; r: number; vy: number; sway: number; phase: number; o: number };
    let flakes: Flake[] = [];
    const make = (top = false): Flake => {
      const r = Math.random() ** 2 * 2.6 + 0.6; // mostly small, a few big ones
      return {
        x: Math.random() * w, y: top ? -10 : Math.random() * h, r,
        vy: 18 + r * 16 + Math.random() * 10, sway: 10 + Math.random() * 22, phase: Math.random() * Math.PI * 2,
        o: 0.35 + Math.min(r / 3.2, 1) * 0.5,
      };
    };
    const resize = () => {
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const target = Math.round(Math.min(140, (w * h) / 14000));
      flakes = Array.from({ length: target }, () => make());
    };
    const tick = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      ctx.clearRect(0, 0, w, h);
      // canvas resizes reset the context state; light mode needs a darker flake to be seen on a pale page
      ctx.fillStyle = document.documentElement.dataset.theme === "light" ? "#7f9cc6" : "#ffffff";
      for (const f of flakes) {
        f.phase += dt * 0.9;
        f.y += f.vy * dt;
        const x = f.x + Math.sin(f.phase) * f.sway;
        if (f.y > h + 10) Object.assign(f, make(true));
        ctx.globalAlpha = f.o;
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(tick);
    };
    const vis = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(tick); }
    };
    resize();
    raf = requestAnimationFrame(tick);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", vis);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [on]);

  if (on === null) return null;
  return (
    <>
      {on && <canvas ref={ref} className="snow" aria-hidden="true" />}
      <button
        type="button"
        className="snow-toggle"
        aria-pressed={on}
        aria-label={on ? "Turn snowfall off" : "Turn snowfall on"}
        title={on ? "Turn snowfall off" : "Turn snowfall on"}
        onClick={() => {
          localStorage.setItem(KEY, on ? "off" : "on");
          setOn(!on);
        }}
      >
        ❄
      </button>
    </>
  );
}
