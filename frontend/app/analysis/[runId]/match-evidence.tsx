"use client";

import { useState } from "react";
import type { Evidence } from "../../api";

const priceLabels = ["home", "draw", "away"] as const;
const historyPageSize = 15;
const dateOnly = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });
const number = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const usd = new Intl.NumberFormat("en", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

function MatchHistory({ history }: { history: NonNullable<Evidence["home_history"]> }) {
  const [count, setCount] = useState(historyPageSize);
  return <details>
    <summary>{number.format(history.matches.length)} historical matches</summary>
    <p>ESPN seasons requested since {history.first_requested_season}. Results were found in {history.seasons_with_results.length} seasons.</p>
    {history.unavailable_seasons.length > 0 && <p>Seasons unavailable from ESPN: {history.unavailable_seasons.join(", ")}.</p>}
    {history.rest_days !== null && <p>{history.rest_days} days between match kickoffs.</p>}
    <ul>
      {history.matches.slice(0, count).map((match) => <li key={match.id}>
        <time dateTime={match.kickoff}>{dateOnly.format(Date.parse(match.kickoff))}</time>
        {" · "}{match.goals_for}–{match.goals_against} vs {match.opponent} · {match.competition}
        {match.venue_side ? ` · ${match.venue_side}` : ""}
        {match.finish !== "regulation" ? ` · ${match.finish}` : ""}
      </li>)}
    </ul>
    {count < history.matches.length && <button className="small-button" type="button" onClick={() => setCount((shown) => shown + historyPageSize)}>
      Show more results
    </button>}
  </details>;
}

function TeamEvidence({ name, context, history, lineup }: {
  name: string;
  context: Evidence["home_context"];
  history: Evidence["home_history"];
  lineup: string[];
}) {
  return <details>
    <summary>{name} squad and history</summary>
    {context && <>
      <p>Coach: {context.coach ? `${context.coach} · ${context.coach_source}` : "Unavailable"}</p>
      {context.formation
        ? <p>Confirmed formation: {context.formation}</p>
        : <p>Confirmed formation unavailable.{context.previous_formation && context.previous_formation_match &&
          <> Previous match: <a href={context.previous_formation_match}>{context.previous_formation}</a>.</>}</p>}
      {lineup.length > 0 && <p>Confirmed starters: {lineup.join(", ")}.</p>}
      {context.standings.rank !== undefined && <p>
        Table position: {context.standings.rank}
        {context.standings.points !== undefined && ` · ${context.standings.points} points`}
        {context.standings.gamesPlayed !== undefined && ` from ${context.standings.gamesPlayed} matches`}
      </p>}
      {Object.entries(context.leaders).map(([category, players]) => <p key={category}>{category}: {players.join(", ")}</p>)}
      {context.players.length > 0 && <details>
        <summary>Season squad · {context.players.length} players</summary>
        <ul>{context.players.map((player) => <li key={player.id}>
          {player.profile_url ? <a href={player.profile_url}>{player.name}</a> : player.name}
          {player.position ? ` · ${player.position}` : ""}
          {player.shirt ? ` · #${player.shirt}` : ""}
          {player.age !== null ? ` · Age ${player.age}` : ""}
        </li>)}</ul>
      </details>}
    </>}
    {history && <MatchHistory history={history} />}
  </details>;
}

export function MatchEvidence({ evidence, home, away }: { evidence: Evidence; home: string; away: string }) {
  const { polymarket, venue_context: venue, weather } = evidence;
  const location = venue && [venue.name, venue.city, venue.region, venue.country].filter(Boolean).join(", ");
  return <>
    {(evidence.home_history || evidence.home_context?.players.length) &&
      <TeamEvidence name={home} context={evidence.home_context} history={evidence.home_history} lineup={evidence.home_lineup} />}
    {(evidence.away_history || evidence.away_context?.players.length) &&
      <TeamEvidence name={away} context={evidence.away_context} history={evidence.away_history} lineup={evidence.away_lineup} />}
    {(location || weather) && <details>
      <summary>Ground and kickoff weather</summary>
      {location && <p>{location}</p>}
      {venue?.capacity && <p>Capacity: {number.format(venue.capacity)}</p>}
      {venue?.surface && <p>Surface: {venue.surface}</p>}
      {!!venue?.officials.length && <p>Match officials: {venue.officials.join(", ")}</p>}
      {weather ? <p>
        {weather.location} · {weather.precision === "city" ? "City-level" : "Stadium-level"} kickoff forecast from Open-Meteo · {weather.temperature_c}°C
        {weather.precipitation_probability !== null && ` · ${weather.precipitation_probability}% chance of precipitation`}
        {weather.wind_kmh !== null && ` · wind ${weather.wind_kmh} km/h`}
        {weather.wind_gusts_kmh !== null && ` · gusts ${weather.wind_gusts_kmh} km/h`}
      </p> : <p>Kickoff weather unavailable.</p>}
    </details>}
    {polymarket && <details>
      <summary>Polymarket 90-minute prices</summary>
      <ul>{priceLabels.map((side) => {
        const quote = polymarket[side];
        const label = side === "home" ? home : side === "away" ? away : "Draw";
        return <li key={side}>
          {label} · {number.format(100 * quote.price)}¢ · {quote.source}
          {quote.spread !== null && ` · spread ${number.format(100 * quote.spread)}¢`}
          {quote.liquidity_usd !== null && ` · ${usd.format(quote.liquidity_usd)} liquidity`}
          {quote.volume_usd !== null && ` · ${usd.format(quote.volume_usd)} volume`}
        </li>;
      })}</ul>
      <p><a href={polymarket.url}>View market on Polymarket</a> · Captured <time dateTime={polymarket.captured_at}>
        {new Date(polymarket.captured_at).toISOString().slice(0, 16).replace("T", " ")} UTC
      </time></p>
    </details>}
    {evidence.news.length > 0 && <details>
      <summary>Team news</summary>
      <ul>{evidence.news.map((item) => <li key={item.url}><a href={item.url}>{item.headline}</a></li>)}</ul>
    </details>}
  </>;
}
