"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Search, CalendarDays } from "lucide-react";
import { dayLabel, localDate, kickoffTime } from "../dates";
import { Crest } from "../match-ui";
import { reportUrl, usePredictions, type Row } from "../predictions/records";
import "./matches.css";

export function Badge({row, side, large = false}: {row: Row; side: "home" | "away"; large?: boolean}) {
  const name = row[side];
  const logo = side === "home" ? row.home_logo : row.away_logo;
  return <Crest large={large} team={{name, id: row.id + side, abbreviation: name.slice(0, 3).toUpperCase(), logo: logo ?? null}} />;
}

export function AnalysisMatches() {
  const {state, retry} = usePredictions();
  const [search, setSearch] = useState("");
  const [date, setDate] = useState("");
  if (state.kind === "loading") return <p className="list-state" role="status">Loading matches…</p>;
  if (state.kind === "error") return <div role="alert" className="list-state">Couldn’t load matches. <button className="small-button" onClick={retry}>Retry</button></div>;
  const byMatch = new Map<string, Row>();
  for (const row of state.rows) {
    const previous = byMatch.get(row.id);
    if (!previous || (previous.retrospective && !row.retrospective) ||
      (previous.retrospective === row.retrospective && Date.parse(row.created) > Date.parse(previous.created))) {
      byMatch.set(row.id, row);
    }
  }
  const now = Date.now();
  const matches = [...byMatch.values()].sort((a,b) => {
    const left = Date.parse(a.kickoff), right = Date.parse(b.kickoff);
    if ((left >= now) !== (right >= now)) return left >= now ? -1 : 1;
    return left >= now ? left - right : right - left;
  });
  const days = [...new Set(matches.map(row => localDate(new Date(row.kickoff))))];
  const grouped = new Map<string, Row[]>();
  for (const row of matches) {
    const day = localDate(new Date(row.kickoff));
    if (date && day !== date) continue;
    if (![row.home, row.away, row.competition].join(" ").toLowerCase().includes(search.trim().toLowerCase())) continue;
    const group = grouped.get(day) ?? [];
    group.push(row);
    grouped.set(day, group);
  }
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return <>
    <div className="review-filters">
      <label className="search"><Search size={17}/><input type="search" placeholder="Search teams or leagues" aria-label="Search analysis" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <label><CalendarDays size={17}/><select aria-label="Match date" value={date} onChange={e => setDate(e.target.value)}>
        <option value="">All dates</option>
        {days.map(day => <option key={day} value={day}>{dayLabel(day, {day:"numeric",month:"short",year:"numeric"})}</option>)}
      </select></label>
    </div>
    {grouped.size === 0 && <p className="list-state">{matches.length ? "No matches fit your search." :
      <>No completed analyses yet. <Link className="small-button" href="/?tab=analysis&source=saved">Browse saved matches</Link></>}</p>}
    {[...grouped].map(([day, rows]) => <section key={day} className="review-day">
      <h2>{dayLabel(day, {weekday:"long",day:"numeric",month:"long"})} <small>{rows.length} {rows.length === 1 ? "match" : "matches"}</small></h2>
      <div className="history-list">
        {rows.map(row => <Link key={row.id} className="review-row" href={reportUrl(row)} prefetch={false}>
          <time dateTime={row.kickoff}>{kickoffTime(row.kickoff, zone)}</time>
          <span className="review-teams">{(["home","away"] as const).map(side => <span key={side}><Badge row={row} side={side}/>{row[side]}</span>)}</span>
          <small>{row.competition}</small><strong>{row.score ? "FT " + row.score : "View"}</strong><ChevronRight size={17}/>
        </Link>)}
      </div>
    </section>)}
  </>;
}
