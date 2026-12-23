"use client";

import { useEffect, useRef, useState } from "react";
import { Star } from "lucide-react";
import { Striker } from "./striker";
import "./match-poster.css";

type Point = { x: number; y: number; z: number };

function unit(x: number, y: number, z: number): Point {
  const length = Math.hypot(x, y, z);
  return { x: x / length, y: y / length, z: z / length };
}

function between(a: Point, b: Point, t: number) {
  return unit(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y), a.z + t * (b.z - a.z));
}

// Truncating each vertex of an icosahedron gives the twelve black panels.
const phi = (1 + Math.sqrt(5)) / 2;
const vertices: Point[] = [];
for (const a of [-1, 1]) {
  for (const b of [-phi, phi]) {
    vertices.push(unit(0, a, b), unit(a, b, 0), unit(b, 0, a));
  }
}

const panels = vertices.map((center) => {
  const neighbors = vertices.filter(
    (p) => p !== center && Math.hypot(p.x - center.x, p.y - center.y, p.z - center.z) < 1.1,
  );
  const angle = (p: Point) =>
    center.z === 0
      ? Math.atan2(p.z, center.x * p.y - center.y * p.x)
      : Math.atan2(p.x - (center.x * p.z) / center.z, p.y - (center.y * p.z) / center.z);
  return neighbors
    .sort((a, b) => angle(a) - angle(b))
    .map((p) => ({
      start: between(center, p, 1 / 3),
      end: between(center, p, 2 / 3),
      drawSeam: vertices.indexOf(center) < vertices.indexOf(p),
    }));
});

function drawBall(ctx: CanvasRenderingContext2D, rotation: number) {
  const radius = ctx.canvas.width / 2;
  const sin = Math.sin(rotation),
    cos = Math.cos(rotation);
  ctx.setTransform(radius, 0, 0, radius, radius, radius);
  ctx.fillStyle = "#fff4d6";
  ctx.fillRect(-1, -1, 2, 2);
  ctx.fillStyle = ctx.strokeStyle = "#161514";
  ctx.lineWidth = 0.015;
  ctx.lineJoin = "round";

  function project({ x, y, z }: Point) {
    const depth = x * sin + z * cos;
    return { x: x * cos - z * sin, y: y * 0.96 - depth * 0.28, z: y * 0.28 + depth * 0.96 };
  }

  function arc(from: Point, to: Point) {
    for (let i = 0; i <= 16; i++) {
      const { x, y, z } = project(between(from, to, i / 16));
      // Pin the hidden portion of a panel to the silhouette.
      const scale = z < 0 ? 1 / Math.hypot(x, y) : 1;
      ctx.lineTo(x * scale, y * scale);
    }
  }

  for (const panel of panels) {
    for (const { start, end, drawSeam } of panel) {
      if (!drawSeam) continue;
      ctx.beginPath();
      arc(start, end);
      ctx.stroke();
    }
    if (panel.every(({ start }) => project(start).z < 0)) continue;
    ctx.beginPath();
    panel.forEach(({ start }, i) => arc(start, panel[(i + 1) % panel.length].start));
    ctx.fill();
    ctx.stroke();
  }
}

function Football({ kicks, onKick }: { kicks: number; onKick: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const end = 0.38 + kicks * 2.25;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    if (!kicks || reduced.matches) {
      drawBall(ctx, end);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const turn = (now: number) => {
      const progress = Math.min(1, Math.max(0, now - start) / 600);
      drawBall(ctx, end - 2.25 * (1 - progress) ** 3);
      if (progress < 1 && !reduced.matches) frame = requestAnimationFrame(turn);
    };
    frame = requestAnimationFrame(turn);
    return () => cancelAnimationFrame(frame);
  }, [kicks]);
  return (
    <button className="football" aria-label="Kick the ball" onClick={onKick}>
      <canvas key={kicks} ref={ref} width="220" height="220" />
    </button>
  );
}

export function MatchPoster({ title }: { title: string }) {
  const [kicks, setKicks] = useState(0);
  const score = kicks ? ((kicks - 1) % 5) + 1 : 0;
  return (
    <header className="match-poster">
      <div className="pitch" aria-hidden="true" />
      <div className="scoreboard">
        <h2>{title}</h2>
        <div className="kick-score" role="status">
          <span>{score === 5 ? "Goal!" : kicks ? score + " / 5 kicks" : "Kick the ball"}</span>
          <div aria-hidden="true">
            {[1, 2, 3, 4, 5].map((n) => (
              <Star key={n} size={20} data-earned={n <= score} />
            ))}
          </div>
        </div>
      </div>
      <div className="practice" data-goal={score === 5}>
        <Striker key={kicks} />
        <Football kicks={kicks} onKick={() => setKicks((count) => count + 1)} />
        {score === 5 && (
          <div className="confetti" aria-hidden="true">
            {Array.from({ length: 16 }, (_, i) => (
              <i key={i} style={{ rotate: i * 22.5 + "deg" }} />
            ))}
          </div>
        )}
      </div>
    </header>
  );
}
