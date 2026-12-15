"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import "./results.css";

const methods = {
  original: "Original brief",
  independent: "Without forecasts",
  enriched: "Enriched evidence",
  live: "Live analysis",
  baseline: "Statistical baseline",
};
const providers = {
  "gemini-decision-1": "Google Decision",
  "meta/muse-ember-1.1:free": "Muse Ember",
  Poisson: "Poisson",
};
const chance = z.number().min(0).max(1);
const record = z.object({
  id: z.string().regex(/^\d+$/), home: z.string(), away: z.string(), competition: z.string(),
  kickoff: z.string().datetime({ offset: true }), created: z.string().datetime({ offset: true }),
  variant: z.enum(["original", "independent", "enriched", "live", "baseline"]), model: z.enum(["gemini-decision-1", "meta/muse-ember-1.1:free", "Poisson"]),
  pick: z.enum(["home", "draw", "away"]), retrospective: z.boolean(),
  probabilities: z.object({ home: chance, draw: chance, away: chance }).nullable(),
  hit: z.boolean().nullable(), score: z.string().nullable(),
});
type Row = z.infer<typeof record>;
type State = {kind: "loading"} | {kind: "error"} | {kind: "ready"; rows: Row[]};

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
    || Number(a.first.variant === "baseline") - Number(b.first.variant === "baseline")
    || (b.total ? b.hits / b.total : -1) - (a.total ? a.hits / a.total : -1)
    || a.first.variant.localeCompare(b.first.variant));
}

function Method({row}: {row: Row}) {
  return <>{providers[row.model]}<small>{methods[row.variant]} · {row.retrospective ? "Replay" : "Pre-match"}</small></>;
}

function MatchRows({rows}: {rows: Row[]}) {
  return <div className="pick-scroll" role="region" aria-label="Fixture predictions" tabIndex={0}>
    <table><thead><tr><th>Fixture</th><th>Model</th><th>Pick</th><th>Home / Draw / Away</th><th>FT</th><th>Result</th></tr></thead>
      <tbody>{rows.map(row => <tr key={[row.id, row.variant, row.model].join("/")}>
        <td><a href={"https://www.espn.com/soccer/match/_/gameId/" + row.id}>{row.home} vs {row.away} ↗</a>
          <small>{row.competition} · {new Date(row.kickoff).toLocaleDateString()}</small></td>
        <td><Method row={row} /></td>
        <td>{row.pick === "draw" ? "Draw" : row[row.pick]}</td>
        <td>{row.probabilities ? [row.probabilities.home, row.probabilities.draw, row.probabilities.away].map(percent).join(" / ") : "Pick only"}</td>
        <td>{row.score ?? "—"}</td><td data-hit={row.hit}>{row.hit === null ? "Pending" : row.hit ? "Hit" : "Miss"}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export function PredictionBoard({fixtureId}: {fixtureId?: string}) {
  const [state, setState] = useState<State>({kind: "loading"});
  const [refresh, setRefresh] = useState(0);
  const [method, setMethod] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const suffix = fixtureId ? "?fixture_id=" + encodeURIComponent(fixtureId) : "";
    fetch("/football-api/predictions" + suffix, {signal: controller.signal, cache: "no-store"})
      .then(async response => {
        if (!response.ok) throw new Error("Unavailable");
        return record.array().parse(await response.json());
      })
      .then(rows => { if (!controller.signal.aborted) setState({kind: "ready", rows}); })
      .catch(() => { if (!controller.signal.aborted) setState({kind: "error"}); });
    return () => controller.abort();
  }, [fixtureId, refresh]);

  if (state.kind === "loading") return <p role="status">Loading predictions…</p>;
  if (state.kind === "error") return <p role="alert">Predictions unavailable. <button className="small-button" onClick={() => setRefresh(refresh + 1)}>Retry</button></p>;
  if (fixtureId) return <section className="pick-board"><h2>Fixture predictions</h2>
    {state.rows.length ? <MatchRows rows={state.rows} /> : <p>No saved model picks for this fixture.</p>}</section>;
  const rows = state.rows.filter(r => (!method || r.variant === method)
    && (!status || status === (r.hit === null ? "pending" : r.retrospective ? "replay" : "pre"))
    && [r.home, r.away, r.competition].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="pick-board">
    <p>Pre-match picks were recorded before kickoff. Replays use archived evidence after the game and may reflect knowledge of the result. Pending games are excluded from accuracy.</p>
    <div className="pick-filters">
      <select aria-label="Prediction timing" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">All timings</option><option value="pre">Settled pre-match</option>
        <option value="replay">Replays</option><option value="pending">Pending</option>
      </select>
      <select aria-label="Evidence" value={method} onChange={e => setMethod(e.target.value)}>
        <option value="">All methods</option>{Object.entries(methods).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <input type="search" aria-label="Team or competition" placeholder="Team or competition" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    {rows.length ? <>
      <div className="pick-scroll" tabIndex={0} role="region" aria-label="Accuracy by model">
        <table><thead><tr><th>Model and evidence</th><th>Accuracy</th><th>Hits</th><th>Misses</th><th>Pending</th></tr></thead>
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
