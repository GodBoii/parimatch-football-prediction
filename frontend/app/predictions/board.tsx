"use client";

import Link from "next/link";
import { useState } from "react";
import { methods, reportUrl, usePredictions, type Row } from "./records";
import "./results.css";

function percent(value: number) {
  return (100 * value).toFixed(1) + "%";
}

function summary(rows: Row[]) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = [row.retrospective, row.variant, row.model].join("/");
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, group]) => {
    const hits = group.filter((r) => r.hit).length;
    const total = group.filter((r) => r.hit !== null).length;
    const losses = group.flatMap(({score, probabilities, hit}) => {
      if (!score || !probabilities || hit === null) return [];
      const [home, away] = score.split(/[–-]/).map(Number);
      if (!Number.isFinite(home) || !Number.isFinite(away)) return [];
      const actual = home === away ? "draw" : home > away ? "home" : "away";
      return [-Math.log(Math.max(1e-15, probabilities[actual]))];
    });
    const loss = losses.length ? (losses.reduce((a,b) => a+b, 0) / losses.length).toFixed(3) : "—";
    return { key, first: group[0], hits, total, loss, pending: group.length - total };
  }).sort(
    (a, b) =>
      Number(!a.total) - Number(!b.total) ||
      Number(a.first.retrospective) - Number(b.first.retrospective) ||
      (b.total ? b.hits / b.total : -1) - (a.total ? a.hits / a.total : -1) ||
      a.first.variant.localeCompare(b.first.variant),
  );
}

function Method({ row }: { row: Row }) {
  return (
    <>
      {row.model}
      <small>
        {methods[row.variant]} · {row.retrospective ? "Replay" : "Pre-match"}
      </small>
    </>
  );
}

function MatchRows({ rows }: { rows: Row[] }) {
  return (
    <div className="pick-scroll" role="region" aria-label="Fixture predictions" tabIndex={0}>
      <table>
        <thead>
          <tr>
            <th>Fixture</th>
            <th>Model</th>
            <th>Pick</th>
            <th>Home / Draw / Away</th>
            <th>FT</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={[row.id, row.variant, row.model].join("/")}>
              <td>
                <Link prefetch={false} href={reportUrl(row)}>
                  {row.home} vs {row.away} ↗
                </Link>
                <small>
                  {row.competition} · {new Date(row.kickoff).toLocaleDateString()}
                </small>
              </td>
              <td data-label="Model">
                <Method row={row} />
              </td>
              <td data-label="Pick">{row.pick === "draw" ? "Draw" : row[row.pick]}</td>
              <td data-label="Home / Draw / Away">
                {row.probabilities
                  ? [row.probabilities.home, row.probabilities.draw, row.probabilities.away]
                      .map(percent)
                      .join(" / ")
                  : "Pick only"}
              </td>
              <td data-label="Full time">{row.score ?? "—"}</td>
              <td data-label="Result" data-hit={row.hit}>
                {row.hit === null ? "Pending" : row.hit ? "Hit" : "Miss"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PredictionBoard() {
  const { state, retry } = usePredictions();
  const [method, setMethod] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  if (state.kind === "loading") return <p role="status">Loading predictions…</p>;
  if (state.kind === "error")
    return (
      <p role="alert">
        Predictions unavailable.{" "}
        <button className="small-button" onClick={retry}>
          Retry
        </button>
      </p>
    );
  if (!state.rows.length)
    return (
      <p className="list-state">
        No predictions yet.
        <Link className="small-button" href="/predictions?source=saved">
          View saved predictions
        </Link>
      </p>
    );
  const saved = state.rows[0].variant === "saved";
  const rows = state.rows.filter(
    (r) =>
      (saved || !method || r.variant === method) &&
      (saved || !status || status === (r.hit === null ? "pending" : r.retrospective ? "replay" : "pre")) &&
      [r.home, r.away, r.competition].join(" ").toLowerCase().includes(search.trim().toLowerCase()),
  );
  const fixtureCount = new Set(rows.map((row) => row.id)).size;
  return (
    <section className="pick-board">
      <p>
        {saved ? (
          <>
            Saved fixtures have no final scores. <Link href="/predictions">See live results</Link>
          </>
        ) : (
          "Only settled games count. Lower log loss means better probability estimates. Replays were made after kickoff."
        )}
      </p>
      <div className="pick-filters">
        {!saved && (
          <>
            <select aria-label="Prediction timing" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All timings</option>
              <option value="pre">Settled pre-match</option>
              <option value="replay">Replays</option>
              <option value="pending">Pending</option>
            </select>
            <select aria-label="Review" value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="">All reviews</option>
              {Object.entries(methods)
                .filter(([id]) => id !== "saved")
                .map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </select>
          </>
        )}
        <input
          type="search"
          aria-label="Team or competition"
          placeholder="Team or competition"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {rows.length ? (
        <>
          {!saved && (
            <div className="pick-scroll" tabIndex={0} role="region" aria-label="Accuracy by model">
              <table>
                <thead>
                  <tr>
                    <th>Model and review</th>
                    <th>Accuracy</th>
                    <th>Log loss</th>
                    <th>Hits</th>
                    <th>Misses</th>
                    <th>Pending</th>
                  </tr>
                </thead>
                <tbody>
                  {summary(rows).map(({ key, first, hits, total, loss, pending }) => (
                    <tr key={key}>
                      <td>
                        <Method row={first} />
                      </td>
                      <td data-label="Accuracy">
                        <strong>{total ? percent(hits / total) : "—"}</strong>
                      </td>
                      <td data-label="Log loss">{loss}</td>
                      <td data-label="Hits">{hits}</td>
                      <td data-label="Misses">{total - hits}</td>
                      <td data-label="Pending">{pending}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <h2>
            {saved ? "Saved picks" : "Match results"} · {fixtureCount}{" "}
            {fixtureCount === 1 ? "fixture" : "fixtures"}
          </h2>
          <MatchRows rows={rows} />
        </>
      ) : (
        <p role="status">No predictions match these filters.</p>
      )}
    </section>
  );
}
