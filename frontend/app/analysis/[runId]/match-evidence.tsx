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

function Availability({ team }: { team: NonNullable<Evidence["home_context"]> }) {
  if (!team.availability.length) return <p>No availability reports. Fitness is unknown.</p>;
  return <details open>
    <summary>Availability · {team.availability.length} reports</summary>
    <p>Reports can change. The match sheet takes priority for selection. Unlisted players have unknown fitness.</p>
    <ul>{team.availability.map(report => {
      const role = team.players.find(p => p.id === report.player_id)?.role;
      return <li key={[report.source, report.player_id ?? report.player, report.status, report.detail].join("-")}>
        <strong>{report.player}</strong> · {report.status}{role && <> · <strong>Listed as {role}</strong></>}
        {report.detail && <><br/>{report.detail}</>}
        <br/><small>{report.source}{report.reported_at && <> · {dateOnly.format(Date.parse(report.reported_at))}</>}</small>
      </li>;
    })}</ul>
  </details>;
}

function WeatherHours({ weather }: { weather: NonNullable<Evidence["weather"]> }) {
  return <>
    <p>{weather.precision === "city" ? "City forecast" : "Stadium forecast"} · {weather.location}
      {weather.latitude != null && weather.longitude != null &&
        <> · <a href={`https://www.openstreetmap.org/?mlat=${weather.latitude}&mlon=${weather.longitude}`}>
          {weather.latitude.toFixed(4)}, {weather.longitude.toFixed(4)}</a></>}
      {weather.elevation_m != null && ` · Forecast elevation ${weather.elevation_m} m`}
    </p>
    {weather.local_kickoff && <p>Local kickoff · {weather.local_kickoff.replace("T", " ")}</p>}
    <ul>{[weather, ...weather.following_hours].map((hour, i) => <li key={hour.forecast_hour}>
      <strong>{i === 0 ? "Kickoff hour · " : ""}{new Date(hour.forecast_hour).toISOString().slice(11, 16)} UTC · {hour.temperature_c}°C</strong>
      {hour.feels_like_c != null && ` · feels like ${hour.feels_like_c}°C`}
      {hour.humidity_pct != null && ` · humidity ${hour.humidity_pct}%`}
      {hour.cloud_cover_pct != null && ` · cloud ${hour.cloud_cover_pct}%`}
      {hour.visibility_km != null && ` · visibility ${hour.visibility_km} km`}
      <br/>
      {hour.precipitation_probability != null && `${hour.precipitation_probability}% chance of precipitation`}
      {hour.precipitation_mm != null && ` · ${hour.precipitation_mm} mm`}
      {hour.wind_kmh != null && ` · wind ${hour.wind_kmh} km/h`}
      {hour.wind_direction_deg != null && ` from ${hour.wind_direction_deg}°`}
      {hour.wind_gusts_kmh != null && ` · gusts ${hour.wind_gusts_kmh} km/h`}
    </li>)}</ul>
    <p><a href="https://open-meteo.com/">Open-Meteo</a> · Precipitation amounts refer to the preceding hour.</p>
  </>;
}

const stats = [
  ["appearances", "appearances"], ["subIns", "as substitute"], ["totalGoals", "goals"],
  ["goalAssists", "assists"], ["shotsOnTarget", "shots on target"], ["saves", "saves"],
  ["yellowCards", "yellow cards"], ["redCards", "red cards"],
] as const;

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
      {Object.entries(context.coach_profile).map(([key, value]) =>
        <p key={key}>{key.charAt(0).toUpperCase() + key.slice(1).replaceAll("_", " ")} · {value}</p>)}
      <p>{context.formation ? `Confirmed formation · ${context.formation}` : "Formation unconfirmed"}
        {context.previous_formation && context.previous_formation_match &&
          <> · Previously <a href={context.previous_formation_match}>{context.previous_formation}</a>
            {context.previous_opponent && ` vs ${context.previous_opponent}`}</>}</p>
      {!lineup.length && <p>Starting XI unconfirmed</p>}
      <Availability team={context}/>
      {lineup.length > 0 && <p>Confirmed starters: {lineup.join(", ")}.</p>}
      {context.standings.rank !== undefined && <p>
        Table position: {context.standings.rank}
        {context.standings.points !== undefined && ` · ${context.standings.points} points`}
        {context.standings.gamesPlayed !== undefined && ` from ${context.standings.gamesPlayed} matches`}
      </p>}
      {Object.entries(context.leaders).map(([category, players]) => <p key={category}>{category}: {players.join(", ")}</p>)}
      {context.players.length > 0 && <details>
        <summary>Player profiles · {context.players.length} players</summary>
        <ul>{context.players.map((player) => <li key={player.id}>
          {player.profile_url ? <a href={player.profile_url}>{player.name}</a> : player.name}
          {player.role && <strong> · {player.role}</strong>}
          {player.previous_start && ` · Started vs ${context.previous_opponent ?? "previous opponent"}`}
          {context.availability.filter(report => report.player_id === player.id).map(report =>
            <strong key={report.source + report.status}> · Reported {report.status}</strong>)}
          {(player.match_position || player.position) && ` · ${player.match_position || player.position}`}
          {player.nationality && ` · ${player.nationality}`}
          {player.shirt ? ` · #${player.shirt}` : ""}
          {player.age !== null ? ` · Age ${player.age}` : ""}
          {Object.keys(player.season_stats).length > 0 && <><br/>Season · {stats
            .filter(([key]) => player.season_stats[key] != null && (key === "appearances" || player.season_stats[key] > 0))
            .map(([key, label]) => {
              const count = player.season_stats[key];
              const unit = count === 1 ? label.replace("shots on target", "shot on target").replace(/s$/, "") : label;
              return `${count} ${unit}`;
            }).join(" · ")}</>}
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
    <p>Evidence collected {new Date(evidence.collected_at).toLocaleString("en-GB", {timeZone: "UTC"})} UTC</p>
    {(evidence.home_history || evidence.home_context) &&
      <TeamEvidence name={home} context={evidence.home_context} history={evidence.home_history} lineup={evidence.home_lineup} />}
    {(evidence.away_history || evidence.away_context) &&
      <TeamEvidence name={away} context={evidence.away_context} history={evidence.away_history} lineup={evidence.away_lineup} />}
    {(location || weather) && <details>
      <summary>Ground and match weather</summary>
      {location && <p>{location}{evidence.fixture?.neutral && " · Neutral venue"}</p>}
      {venue?.capacity && <p>Capacity: {number.format(venue.capacity)}</p>}
      {venue?.surface && <p>Surface: {venue.surface}</p>}
      {!!venue?.officials.length && <p>Match officials: {venue.officials.join(", ")}</p>}
      {weather ? <WeatherHours weather={weather}/> : <p>Kickoff weather unavailable.</p>}
    </details>}
    {polymarket && <details>
      <summary>Match odds</summary>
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
      <p><a href={polymarket.url}>View match odds</a> · Captured <time dateTime={polymarket.captured_at}>
        {new Date(polymarket.captured_at).toISOString().slice(0, 16).replace("T", " ")} UTC
      </time></p>
    </details>}
    {evidence.news.length > 0 && <details>
      <summary>Team news</summary>
      <ul>{evidence.news.map((item) => <li key={item.url}><a href={item.url}>{item.headline}</a></li>)}</ul>
    </details>}
  </>;
}
