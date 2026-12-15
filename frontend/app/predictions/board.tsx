"use client";

import Link from "next/link";
import { useState } from "react";
import { methods, usePredictions, type Row } from "./records";
import "./results.css";

function percent(value: number) { return (100 * value).toFixed(1) + "%"; }

function summary(rows: Row[]) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = [row.retrospective, row.variant, row.model].join("/");
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, group]) => {
    const hits = group.filter(r => r.hit).length;
    const total = group.filter(r => r.hit !== null).length;
    return {key, first: group[0], hits, total, pending: group.length - total};
  }).sort((a, b) => Number(!a.total) - Number(!b.total)
    || Number(a.first.retrospective) - Number(b.first.retrospective)
    || (b.total ? b.hits / b.total : -1) - (a.total ? a.hits / a.total : -1)
    || a.first.variant.localeCompare(b.first.variant));
}

function Method({row}: {row: Row}) {
  return <>{row.model}<small>{methods[row.variant]} · {row.retrospective ? "Replay" : "Pre-match"}</small></>;
}

function MatchRows({rows}: {rows: Row[]}) {
  return <div className="pick-scroll" role="region" aria-label="Fixture predictions" tabIndex={0}>
    <table><thead><tr><th>Fixture</th><th>Model</th><th>Pick</th><th>Home / Draw / Away</th><th>FT</th><th>Result</th></tr></thead>
      <tbody>{rows.map(row => <tr key={[row.id, row.variant, row.model].join("/")}>
        <td><Link prefetch={false} href={"/analysis/match-" + row.id + "?view=" + row.variant}>{row.home} vs {row.away} ↗</Link>
          <small>{row.competition} · {new Date(row.kickoff).toLocaleDateString()}</small></td>
        <td><Method row={row} /></td>
        <td>{row.pick === "draw" ? "Draw" : row[row.pick]}</td>
        <td>{row.probabilities ? [row.probabilities.home, row.probabilities.draw, row.probabilities.away].map(percent).join(" / ") : "Pick only"}</td>
        <td>{row.score ?? "—"}</td><td data-hit={row.hit}>{row.hit === null ? "Pending" : row.hit ? "Hit" : "Miss"}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export function PredictionBoard() {
  const {state, retry} = usePredictions();
  const [method, setMethod] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  if (state.kind === "loading") return <p role="status">Loading predictions…</p>;
  if (state.kind === "error") return <p role="alert">Predictions unavailable. <button className="small-button" onClick={retry}>Retry</button></p>;
  const rows = state.rows.filter(r => (!method || r.variant === method)
    && (!status || status === (r.hit === null ? "pending" : r.retrospective ? "replay" : "pre"))
    && [r.home, r.away, r.competition].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="pick-board">
    <p>Pre-match picks were saved before kickoff. Replays were made after the final whistle. Only finished games count toward accuracy.</p>
    <div className="pick-filters">
      <select aria-label="Prediction timing" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">All timings</option><option value="pre">Settled pre-match</option>
        <option value="replay">Replays</option><option value="pending">Pending</option>
      </select>
      <select aria-label="Review" value={method} onChange={e => setMethod(e.target.value)}>
        <option value="">All reviews</option>{Object.entries(methods).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <input type="search" aria-label="Team or competition" placeholder="Team or competition" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    {rows.length ? <>
      <div className="pick-scroll" tabIndex={0} role="region" aria-label="Accuracy by model">
        <table><thead><tr><th>Model and review</th><th>Accuracy</th><th>Hits</th><th>Misses</th><th>Pending</th></tr></thead>
          <tbody>{summary(rows).map(({key, first, hits, total, pending}) => <tr key={key}>
            <td><Method row={first} /></td><td><strong>{total ? percent(hits / total) : "—"}</strong></td>
            <td>{hits}</td><td>{total - hits}</td><td>{pending}</td></tr>)}</tbody>
        </table>
      </div>
      <h2>Match results · {new Set(rows.map(r => r.id)).size} fixtures</h2>
      <MatchRows rows={rows} />
    </> : <p role="status">No predictions match these filters.</p>}
  </section>;
}
