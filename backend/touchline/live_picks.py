"""Live evidence enrichment and independent predictions for a scheduled fixture."""

import asyncio
import logging
import math
import os
from datetime import UTC, datetime
from pathlib import Path

import httpx

from .analyst import fixture_tools, result_summary
from .benchmarks import Entry, results, save
from .feed import ESPN, formation, roster_for, starting_lineup
from .match_sources import object_rows, object_value
from .picks import MODEL, MODELS, decide, enrich
from .schemas import Evidence, Forecast, Result

LOG = logging.getLogger(__name__)


def price_history(summary: dict) -> list[dict]:
    """Private audit data only. Never include in either model request."""
    lines = []
    for row in object_rows(summary.get("odds")):
        market = object_value(row.get("moneyline"))
        prices = {
            side: {
                stage: object_value(object_value(market.get(side)).get(stage)).get("odds")
                for stage in ("open", "current", "close")
            }
            for side in ("home", "draw", "away")
        }
        if any(any(values.values()) for values in prices.values()):
            lines.append({"provider": object_value(row.get("provider")).get("name"), "odds": prices})
    return lines


def distance_km(venue: dict, e: Evidence) -> int | None:
    point = object_value(venue.get("coordinates")) or venue
    lat, lon = point.get("latitude"), point.get("longitude")
    if not e.weather or type(lat) not in (int, float) or type(lon) not in (int, float):
        return None
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return None
    a, b = math.radians(lat), math.radians(e.weather.latitude)
    delta = math.radians(lon - e.weather.longitude)
    h = math.sin((a - b) / 2) ** 2 + math.cos(a) * math.cos(b) * math.sin(delta / 2) ** 2
    return round(12742 * math.asin(math.sqrt(min(1, h))))


def table_facts(summary: dict, e: Evidence) -> dict:
    facts = {}
    for group in object_rows(object_value(summary.get("standings")).get("groups")):
        entries = object_rows(object_value(group.get("standings")).get("entries"))
        teams = {}
        for entry in entries:
            key = str(object_value(entry.get("team")).get("id") or entry.get("id"))
            stats = {s.get("name"): s.get("value") for s in object_rows(entry.get("stats"))}
            if all(type(stats.get(k)) in (float, int) for k in ("gamesPlayed", "ties", "points")):
                teams[key] = stats
        if not {e.fixture.home.id, e.fixture.away.id} <= teams.keys():
            continue
        played = sum(t["gamesPlayed"] for t in teams.values())
        if played:
            facts["table_draw_rate"] = round(sum(t["ties"] for t in teams.values()) / played, 4)
        for side, matches in (("home", e.home_results), ("away", e.away_results)):
            facts[side + "_opponent_points_per_match"] = {
                m.opponent: round(t["points"] / t["gamesPlayed"], 2)
                for m in matches[:8]
                if (t := teams.get(m.opponent_id)) and t["gamesPlayed"]
            }
        break
    return facts


async def previous_match(
    client: httpx.AsyncClient, match: Result, team_id: str, starters: list[str], e: Evidence
) -> dict:
    response = await client.get(f"{ESPN}/all/summary", params={"event": match.id}, timeout=4)
    raw = response.raise_for_status().json()
    if raw["header"]["id"] != match.id:
        raise ValueError("Previous fixture mismatch")
    facts = {"date": match.kickoff.date().isoformat(), "opponent": match.opponent}
    info = object_value(raw.get("gameInfo"))
    facts["officials"] = [o.get("displayName") or o.get("fullName") for o in object_rows(info.get("officials"))]
    facts["straight_line_km_to_upcoming_location"] = distance_km(object_value(info.get("venue")), e)
    for row in object_rows(object_value(raw.get("boxscore")).get("teams")):
        key = str(object_value(row.get("team")).get("id"))
        if key in (team_id, match.opponent_id):
            facts["for" if key == team_id else "against"] = {
                s["name"]: s.get("displayValue")
                for s in object_rows(row.get("statistics"))
                if s.get("name")
                in (
                    "expectedGoals",
                    "xG",
                    "totalShots",
                    "shotsOnTarget",
                    "possessionPct",
                    "yellowCards",
                    "redCards",
                    "foulsCommitted",
                )
            }
    roster = roster_for(raw, team_id)
    facts["formation"] = formation(roster)
    previous = starting_lineup(roster, match.venue_side or "")
    if previous and starters:
        facts["changed_starters"] = len(set(starters) - set(previous))
    return facts


async def live_facts(client: httpx.AsyncClient, e: Evidence, forecast: Forecast | None, summary: dict) -> dict:
    f = e.fixture
    tools = fixture_tools(e, forecast)
    facts = {
        "home": f.home.name,
        "away": f.away.name,
        "competition": f.competition,
        "neutral": f.neutral,
        "kickoff": f.kickoff.isoformat(),
        "snapshot_time": e.collected_at.isoformat(),
        "history": tools["get_team_history"](),
        "venue_weather": tools["get_venue_weather"](),
        "team_context": tools["get_squad_context"](),
        "observations": enrich(e),
        "table": table_facts(summary, e),
        "assessment": (
            "Compare confirmed roles with earlier shapes, regular starters and positional cover. "
            "Use season appearances, substitutions and output to judge the impact of absences. "
            "Do not double count a report and a lineup change. Check the strongest case against your pick."
        ),
    }
    for side, team, matches, starters in (
        ("home", f.home, e.home_results, e.home_lineup),
        ("away", f.away, e.away_results, e.away_lineup),
    ):
        recent = [m for m in matches if m.kickoff < e.collected_at and m.id != f.id]
        detail = facts["observations"][side]
        detail["confirmed_lineup"] = starters
        detail["recent_results"] = [result_summary(r) for r in recent[:8]]
        prior = await asyncio.gather(
            *(
                previous_match(client, match, team.id, starters if i == 0 else [], e)
                for i, match in enumerate(recent[:3])
            ),
            return_exceptions=True,
        )
        detail["prior_stats"] = [item for item in prior if isinstance(item, dict)]
        if len(detail["prior_stats"]) < len(prior):
            LOG.warning("Partial prior match stats for %s %s", f.id, side)
    return facts


async def record_live(path: Path, e: Evidence, forecast: Forecast | None, summary: dict) -> None:
    existing = {r["model"] for r in results(path, e.fixture.id) if r["variant"] == "live"}
    needed = [
        m
        for m in MODELS
        if m not in existing and os.getenv("GEMINI_API_KEY" if m == MODEL else "OPENROUTER_API_KEY")
    ]
    if not needed:
        return
    async with httpx.AsyncClient(timeout=22) as client:
        facts = await live_facts(client, e, forecast, summary)
        if datetime.now(UTC) >= e.fixture.kickoff:
            return

        async def record(model: str) -> None:
            try:
                async with asyncio.timeout(26):
                    pick, probabilities, preview = await decide(client, model, facts, report=True)
                now = datetime.now(UTC)
                if now < e.fixture.kickoff:
                    save(
                        path,
                        [
                            Entry(
                                fixture=e.fixture,
                                variant="live",
                                model=model,
                                created=now,
                                facts={
                                    "input": facts,
                                    "match_evidence": e.model_dump(
                                        mode="json", exclude={"home_history", "away_history", "polymarket"},
                                    ),
                                    "excluded_bookmaker_prices": price_history(summary),
                                    "preview": preview,
                                },
                                pick=pick,
                                probabilities=probabilities,
                            )
                        ],
                    )
            except (
                TimeoutError,
                httpx.HTTPError,
                KeyError,
                TypeError,
                ValueError,
                IndexError,
                AttributeError,
            ) as exc:
                LOG.warning("Independent forecast failed for %s %s (%s)", e.fixture.id, model, type(exc).__name__)

        await asyncio.gather(*(record(m) for m in needed))
