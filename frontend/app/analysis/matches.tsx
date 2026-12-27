"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronRight, Search, CalendarDays } from "lucide-react";
import { dayLabel, localDate, kickoffTime } from "../dates";
import { Crest } from "../match-ui";
import { reportUrl, usePredictions, type Row } from "../predictions/records";
import { analysisUrl, type Run } from "../api";
import "./matches.css";

export function Badge({row, side, large = false}: {row: Match; side: "home" | "away"; large?: boolean}) {
  const name = row[side];
  const logo = side === "home" ? row.home_logo : row.away_logo;
  return <Crest large={large} team={{name, id: row.id + side, abbreviation: name.slice(0, 3).toUpperCase(), logo: logo ?? null}} />;
}

type Match = Pick<Row, "id" | "home" | "away" | "home_logo" | "away_logo" | "kickoff" | "competition">;
type Entry = Match & { href: string; score?: string | null; label: string; createdAt?: string; runs: Run[] };
const status = {
  queued: "Queued", running: "Running", completed: "Complete",
  insufficient: "Insufficient evidence", failed: "Failed",
};

function collectMatches(rows: Row[], runs: Run[]) {
  const predictions = new Map<string, Row>();
  for (const row of rows) {
    const previous = predictions.get(row.id);
    if (!previous || (previous.retrospective && !row.retrospective) ||
      (previous.retrospective === row.retrospective && Date.parse(row.created) > Date.parse(previous.created))) {
      predictions.set(row.id, row);
    }
  }
  const entries = new Map<string, Entry>();
  for (const row of predictions.values()) {
    entries.set(row.id, {...row, href: reportUrl(row), label: "View", runs: []});
  }
  for (const run of runs) {
    const {id, home, away, competition, kickoff} = run.fixture;
    const existing = entries.get(id);
    if (existing) existing.runs.push(run);
    else entries.set(id, {
      id, home: home.name, away: away.name, home_logo: home.logo, away_logo: away.logo,
      competition, kickoff, href: analysisUrl(run.id), label: status[run.status], createdAt: run.created_at, runs: [],
    });
  }
  return [...entries.values()];
}

function normalize(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

export function AnalysisMatches({runs}: {runs?: Run[]}) {
  const history = runs !== undefined;
  const {state, retry} = usePredictions();
  const [search, setSearch] = useState("");
  const [date, setDate] = useState("");
  const [tick, refreshClock] = useState(0);
  const now = Date.now();
  const query = normalize(search.trim());
  const matches = collectMatches(state.kind === "ready" ? state.rows : [], runs ?? []);
  const upcoming = matches.filter(row => Date.parse(row.kickoff) > now && !row.score);
  const next = upcoming.reduce((time, row) => Math.min(time, Date.parse(row.kickoff)), Infinity);

  useEffect(() => {
    if (history || !Number.isFinite(next)) return;
    const timer = window.setTimeout(() => refreshClock(n => n + 1), Math.min(next - Date.now(), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [history, next, tick]);

  if (state.kind === "loading" && !matches.length) return <p className="list-state" role="status">Loading matches…</p>;
  const visible = history || query ? matches : upcoming;
  const grouped = new Map<string, Entry[]>();
  const days = new Set<string>();
  const terms = query.split(/\s+/).filter(word => word !== "vs" && word !== "vs.");
  for (const row of visible.sort((a,b) => {
    const left = Date.parse(a.kickoff), right = Date.parse(b.kickoff);
    if (history) return right - left;
    if ((left > now) !== (right > now)) return left > now ? -1 : 1;
    return left > now ? left - right : right - left;
  })) {
    const day = localDate(new Date(row.kickoff));
    days.add(day);
    const title = normalize([row.home, row.away, row.competition].join(" "));
    if (!terms.every(term => title.includes(term))) continue;
    const group = grouped.get(day) ?? [];
    group.push(row);
    grouped.set(day, group);
  }
  const selected = days.has(date) ? date : "";
  const groups = [...grouped].filter(([day]) => !selected || day === selected);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return <>
    {state.kind === "error" && <div role="alert" className="list-state">Couldn’t load predictions. <button className="small-button" onClick={retry}>Retry</button></div>}
    <div className="review-filters">
      <label className="search"><Search size={17}/><input type="search"
        placeholder={history ? "Search teams or leagues" : "Search upcoming, live & past matches"}
        aria-label={history ? "Search history" : "Search analysis"} value={search}
        onChange={e => {
          setSearch(e.target.value);
          if (!history && !e.target.value.trim()) setDate("");
        }} /></label>
      <label><CalendarDays size={17}/><select aria-label="Match date" value={selected} onChange={e => setDate(e.target.value)}>
        <option value="">All dates</option>
        {[...days].map(day => <option key={day} value={day}>{dayLabel(day, {day:"numeric",month:"short",year:"numeric"})}</option>)}
      </select></label>
    </div>
    {state.kind === "ready" && !groups.length && <p className="list-state" role="status">
      {query || selected ? <>No matches found. <button className="small-button" onClick={() => {setSearch(""); setDate("");}}>Clear filters</button></>
        : matches.length ? "No upcoming analyses. Search for a live or past match."
        : <>No analyses yet. <Link className="small-button" href={history ? "/" : "/?tab=analysis&source=saved"}>{history ? "Choose a match" : "Browse saved matches"}</Link></>}
    </p>}
    {groups.map(([day, rows]) => <section key={day} className="review-day">
      <h2>{dayLabel(day, {weekday:"long",day:"numeric",month:"long",year:"numeric"})} <small>{rows.length} {rows.length === 1 ? "match" : "matches"}</small></h2>
      <div className="history-list">
        {rows.map(row => <div key={row.id} className="review-entry">
          <Link className="review-row" href={row.href} prefetch={false}>
            <time dateTime={row.kickoff}>{kickoffTime(row.kickoff, zone)}</time>
            <span className="review-teams">{(["home","away"] as const).map(side => <span key={side}><Badge row={row} side={side}/>{row[side]}</span>)}</span>
            <small>{row.competition}{row.createdAt && <><br/>Run · {new Date(row.createdAt).toLocaleString()}</>}</small>
            <strong>{row.score ? "FT " + row.score : row.label}</strong><ChevronRight size={17}/>
          </Link>
          {row.runs.map(run => <Link className="review-run" key={run.id} prefetch={false} href={analysisUrl(run.id)}>
            Run · {new Date(run.created_at).toLocaleString()} · {status[run.status]} <ChevronRight size={14}/>
          </Link>)}
        </div>)}
      </div>
    </section>)}
  </>;
}
