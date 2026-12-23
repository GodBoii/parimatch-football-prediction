"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { ChevronLeft, Check } from "lucide-react";
import { MatchEvidence } from "./[runId]/match-evidence";
import { Badge } from "./matches";
import { Chances } from "../spotlight";
import type { Snapshot } from "../snapshot";
import { methods, pickName, usePredictions, type Method, type Row } from "../predictions/records";

const choices: Method[] = ["10m", "60m", "6h", "24h", "48h", "early", "live", "original", "enriched", "independent", "baseline"];

function Form({row, side}: {row: Row; side: "home" | "away"}) {
  const matches = row.form?.[side] ?? [];
  if (!matches.length) return null;
  return <details className="review-form">
    <summary>{row[side]}<span>{matches.slice(0, 5).map(({score_for_against: [a,b]}, index) => {
      const outcome = a > b ? "W" : a < b ? "L" : "D";
      return <b key={index} className={"form-result form-" + outcome}>{outcome}</b>;
    })}</span></summary>
    {matches.map(({date, opponent, score_for_against: [a,b]}) => <div key={date + opponent}>
      <time dateTime={date}>{new Date(date + "T12:00:00").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"})}</time>
      <span>vs {opponent}</span><b>{a}–{b}</b>
    </div>)}
  </details>;
}

function Prediction({row}: {row: Row}) {
  return <article className="review-pick">
    <div><h2>{row.model}</h2>{row.hit !== null && <span data-hit={row.hit}>{row.hit ? "Correct" : "Missed"}</span>}</div>
    <strong>{pickName(row)}</strong>
    {row.probabilities && <div className="review-chances">
      {(["home","draw","away"] as const).map(side =>
        <div key={side} data-lead={row.pick === side}>
          <span>{side === "home" ? "Home" : side === "away" ? "Away" : "Draw"}</span>
          <b>{((row.probabilities?.[side] ?? 0)*100).toFixed(1)}%</b>
        </div>)}
    </div>}
  </article>;
}

function Activity({row}: {row: Row}) {
  const total = (row.form?.home.length ?? 0) + (row.form?.away.length ?? 0);
  const saved = new Date(row.created).toLocaleString("en-GB", {day:"numeric", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit"});
  const preview = row.preview && !/\b(?:openrouter|gemini|muse|poisson|polymarket|tokens?|prompt|json|LLM|API)\b/i.test(row.preview) ? row.preview : null;
  return <section className="review-activity">
    <h2>{row.model} <span>Match analysis</span></h2>
    {preview ? <p>{preview}</p> : <p>No written preview was saved for this match.</p>}
    <h3>Analysis activity</h3>
    <ul>
      {total > 0 && <li><Check size={16}/>Recent form from {total} matches</li>}
      {!!row.meetings && <li><Check size={16}/>{row.meetings} previous {row.meetings === 1 ? "meeting" : "meetings"}</li>}
      {row.weather && <li><Check size={16}/>Kickoff weather included</li>}
      <li><Check size={16}/>Prediction saved on {saved}</li>
    </ul>
    {total > 0 && <><h3>Recent form</h3><Form row={row} side="home"/><Form row={row} side="away"/></>}
  </section>;
}

export function MatchReport({id, embedded = false, saved}: {id: string; embedded?: boolean; saved?: Snapshot}) {
  const {state, retry} = usePredictions(id);
  const requested = useSearchParams().get("view");
  const [choice, setChoice] = useState<Method | undefined>(() => choices.find(v => v === requested));
  if (saved && (state.kind !== "ready" || !state.rows.length)) {
    const pick = saved.picks[0];
    return <section className="review-pick saved-forecast">
      <h2>Saved prediction</h2>
      <strong>{pick === "draw" ? "Draw" : saved.fixture[pick].name + " win"}</strong>
      <Chances saved={saved}/>
      {state.kind === "error" && <p>Extra match details are unavailable. <button className="small-button" onClick={retry}>Retry</button></p>}
    </section>;
  }
  if (state.kind === "loading") return <p role="status" className="list-state">Opening analysis…</p>;
  if (state.kind === "error") return <p role="alert" className="list-state">Couldn’t load predictions. <button className="small-button" onClick={retry}>Retry</button></p>;
  const variants = choices.filter(v => state.rows.some(r => r.variant === v));
  const selected = choice && variants.includes(choice) ? choice : variants[0];
  const order = (r: Row) => r.model === "Touchline model" ? 0 : r.model.startsWith("Touchline") ? 1
    : r.model.startsWith("Reasoning") ? 2 : r.model === "Decision model" ? 3 : 4;
  const rows = state.rows.filter(r => r.variant === selected).sort((a,b) => order(a) - order(b));
  const row = rows[0];
  if (!row) return <p className="list-state">No match predictions have been saved yet.</p>;
  const first = rows.find(r => r.model.startsWith("Reasoning model"));
  return <>
    {!embedded && <header className="review-heading">
      <p>{row.competition} · {new Date(row.kickoff).toLocaleString("en-GB", {day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"})}</p>
      <h1><Badge row={row} side="home" large/>{row.home} <span>{row.score ?? "vs"}</span> {row.away}<Badge row={row} side="away" large/></h1>
    </header>}
    {variants.length > 1 && <div className="review-options" role="group" aria-label="Saved predictions">
      {variants.map(v => <button key={v} aria-pressed={selected === v} onClick={() => setChoice(v)}>{methods[v]}</button>)}
    </div>}
    {row.model.startsWith("Touchline") && <p className="review-note">{row.model} · {methods[selected]} before kickoff · External forecasts and odds carry 0% weight. Other picks are shown for comparison.</p>}
    {row.retrospective && <p className="review-note">This review was made after the final whistle.</p>}
    <div className="review-picks">{rows.map(item => <Prediction row={item} key={item.model}/>)}</div>
    {row.quality && <section className="review-activity">
      <h2>Chance quality <span>Historical observations</span></h2>
      <p>Average expected goals created and conceded across up to 10 recent games. Coverage varies by team. These observations are separate from the score forecast.</p>
      {(["home", "away"] as const).map(side => {
        const stats = row.quality![side];
        return <p key={side}><strong>{row[side]}</strong> · {stats.xg === null ? "xG unavailable" : `${stats.xg.toFixed(2)} xG (${stats.coverage} games)`} · {stats.xga === null ? "xGA unavailable" : `${stats.xga.toFixed(2)} xGA (${stats.conceded_coverage} games)`}
          {stats.rest !== null && ` · ${stats.rest} days between kickoffs`} · {stats.starters === 11 ? "XI confirmed" : "XI unconfirmed"}
        </p>;
      })}
    </section>}
    {rows.length === 1 && <p className="review-note">Only one prediction is available for this match.</p>}
    {first && <Activity row={first}/>}
    {!embedded && rows.filter((item, i) => item.match_evidence &&
      rows.findIndex(other => other.match_evidence?.collected_at === item.match_evidence?.collected_at) === i
    ).map(item => item.match_evidence && <section className="review-activity" key={item.model}>
      <h2>Match details <span>{item.model}</span></h2>
      <MatchEvidence evidence={item.match_evidence} home={item.home} away={item.away}/>
    </section>)}
  </>;
}

export function MatchPage({id}: {id: string}) {
  return <main className="shell run-page" id="main-content" tabIndex={-1}>
    <div className="report-nav"><Link href="/?tab=analysis" className="back-link"><ChevronLeft size={18}/>Analysis</Link>
      <Link className="back-link" href="/predictions">Prediction results</Link></div>
    <MatchReport id={id}/>
  </main>;
}
