"""Live evidence enrichment and independent predictions for a scheduled fixture."""

import asyncio
import json
import logging
import math
import os
import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

import httpx

from .analyst import fixture_tools, result_summary
from .benchmarks import Entry, phase, results, save
from .feed import ESPN, formation, roster_for, starting_lineup
from .match_sources import object_rows, object_value
from .picks import MODEL, MODELS, PROMPT_VERSION, decide, enrich
from .schemas import Evidence, Forecast, Result

LOG = logging.getLogger(__name__)


def price_history(summary: dict) -> list[dict]:
    """Private audit data only. Never include in either model request."""
    lines = []
    for row in object_rows(summary.get("odds")):
        market = object_value(row.get("moneyline"))
        prices = {
            side: {
                stage: object_value(object_value(market.get(side)).get(stage)).get(
                    "odds"
                )
                for stage in ("open", "current", "close")
            }
            for side in ("home", "draw", "away")
        }
        if any(any(values.values()) for values in prices.values()):
            lines.append(
                {
                    "provider": object_value(row.get("provider")).get("name"),
                    "odds": prices,
                }
            )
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
    h = (
        math.sin((a - b) / 2) ** 2
        + math.cos(a) * math.cos(b) * math.sin(delta / 2) ** 2
    )
    return round(12742 * math.asin(math.sqrt(min(1, h))))


def table_facts(summary: dict, e: Evidence) -> dict:
    facts = {}
    for group in object_rows(object_value(summary.get("standings")).get("groups")):
        entries = object_rows(object_value(group.get("standings")).get("entries"))
        teams = {}
        for entry in entries:
            key = str(object_value(entry.get("team")).get("id") or entry.get("id"))
            stats = {
                s.get("name"): s.get("value") for s in object_rows(entry.get("stats"))
            }
            if all(
                type(stats.get(k)) in (float, int)
                for k in ("gamesPlayed", "ties", "points")
            ):
                teams[key] = stats
        if not {e.fixture.home.id, e.fixture.away.id} <= teams.keys():
            continue
        played = sum(t["gamesPlayed"] for t in teams.values())
        if played:
            facts["table_draw_rate"] = round(
                sum(t["ties"] for t in teams.values()) / played, 4
            )
        for side, matches in (("home", e.home_results), ("away", e.away_results)):
            facts[side + "_opponent_points_per_match"] = {
                m.opponent: round(t["points"] / t["gamesPlayed"], 2)
                for m in matches[:8]
                if (t := teams.get(m.opponent_id)) and t["gamesPlayed"]
            }
        break
    return facts


async def previous_match(
    client: httpx.AsyncClient,
    match: Result,
    team_id: str,
    starters: list[str],
    e: Evidence,
) -> dict:
    response = await client.get(
        f"{ESPN}/all/summary", params={"event": match.id}, timeout=4
    )
    raw = response.raise_for_status().json()
    if raw["header"]["id"] != match.id:
        raise ValueError("Previous fixture mismatch")
    game = raw["header"]["competitions"][0]
    if game["status"]["type"]["name"] != "STATUS_FULL_TIME" or {
        str(c["team"]["id"]) for c in game["competitors"]
    } != {team_id, match.opponent_id}:
        raise ValueError("Unverified regulation stats")
    facts = {"date": match.kickoff.date().isoformat(), "opponent": match.opponent}
    info = object_value(raw.get("gameInfo"))
    facts["officials"] = [
        o.get("displayName") or o.get("fullName")
        for o in object_rows(info.get("officials"))
    ]
    facts["straight_line_km_to_upcoming_location"] = distance_km(
        object_value(info.get("venue")), e
    )
    for row in object_rows(object_value(raw.get("boxscore")).get("teams")):
        key = str(object_value(row.get("team")).get("id"))
        if key in (team_id, match.opponent_id):
            facts["for" if key == team_id else "against"] = {
                s["name"]: float(str(s["displayValue"]).rstrip("%"))
                for s in object_rows(row.get("statistics"))
                if str(s.get("displayValue", ""))
                .rstrip("%")
                .replace(".", "", 1)
                .isdigit()
                and s.get("name")
                in (
                    "expectedGoals",
                    "xG",
                    "totalShots",
                    "shotsInsideBox",
                    "bigChances",
                    "wonCorners",
                    "expectedAssists",
                    "nonPenaltyExpectedGoals",
                    "accurateCrosses",
                    "setPieceGoals",
                    "expectedGoalsOnTarget",
                    "progressivePasses",
                    "progressiveCarries",
                    "finalThirdEntries",
                    "ppda",
                    "bigChancesCreated",
                    "shotsOnPost",
                    "shotsOutsideBox",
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


def performance(rows):
    output = {}
    for key in ("for", "against"):
        stats = [item[key] for item in rows if key in item]
        paired = [
            (s.get("xG", s.get("expectedGoals")), s.get("totalShots")) for s in stats
        ]
        xg = [v for v, _ in paired if v is not None]
        shots = [(v, n) for v, n in paired if v is not None and n]
        output[key] = {
            "matches": len(stats),
            "observed_means": {
                name: {
                    "mean": round(sum(values) / len(values), 2),
                    "sample": len(values),
                }
                for name in sorted({k for row in stats for k in row})
                for values in [[row[name] for row in stats if name in row]]
            },
            "xg_matches": len(xg),
            "mean_xg": round(sum(xg) / len(xg), 3) if xg else None,
            "xg_per_shot": round(sum(v for v, n in shots) / sum(n for v, n in shots), 3)
            if shots
            else None,
        }
    return output


async def live_facts(
    client: httpx.AsyncClient,
    e: Evidence,
    forecast: Forecast | None,
    summary: dict,
    path: Path | None = None,
) -> dict:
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
        "prompt_version": PROMPT_VERSION,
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

        async def collect(i, match, team=team, starters=starters):
            if path and i:
                with closing(sqlite3.connect(path)) as db:
                    db.execute(
                        "CREATE TABLE IF NOT EXISTS match_stats (id TEXT, team TEXT, payload TEXT, PRIMARY KEY(id,team))"
                    )
                    row = db.execute(
                        "SELECT payload FROM match_stats WHERE id=? AND team=?",
                        (match.id, team.id),
                    ).fetchone()
                if row:
                    result = json.loads(row[0])
                    return result
            result = await previous_match(
                client, match, team.id, starters if i == 0 else [], e
            )
            if path and i and "for" in result and "against" in result:
                with closing(sqlite3.connect(path)) as db, db:
                    db.execute(
                        "INSERT OR IGNORE INTO match_stats VALUES (?,?,?)",
                        (
                            match.id,
                            team.id,
                            json.dumps(
                                {
                                    k: v
                                    for k, v in result.items()
                                    if k != "straight_line_km_to_upcoming_location"
                                }
                            ),
                        ),
                    )
            return result

        prior = await asyncio.gather(
            *(collect(i, match) for i, match in enumerate(recent[:10])),
            return_exceptions=True,
        )
        detail["prior_stats"] = [item for item in prior if isinstance(item, dict)]
        detail["performance"] = performance(detail["prior_stats"])
        if len(detail["prior_stats"]) < len(prior):
            LOG.warning("Partial prior match stats for %s %s", f.id, side)
    for side, other in (("home", "away"), ("away", "home")):
        attack = facts["observations"][side]["performance"]["for"]["observed_means"]
        defense = facts["observations"][other]["performance"]["against"][
            "observed_means"
        ]
        facts["observations"][side]["matchups"] = {
            key: {"created": attack[key], "opponent_allowed": defense[key]}
            for key in (
                "shotsInsideBox",
                "wonCorners",
                "accurateCrosses",
                "bigChances",
                "setPieceGoals",
                "shotsOnTarget",
            )
            if key in attack and key in defense
        }
    return facts


async def record_live(
    path: Path,
    e: Evidence,
    forecast: Forecast | None,
    summary: dict,
    *,
    allow_ai: bool = True,
) -> None:
    stage = phase(e.fixture, e.collected_at)
    existing = {
        r["model"] for r in results(path, e.fixture.id) if r["variant"] == stage
    }
    needed = [
        m
        for m in MODELS
        if allow_ai
        and m not in existing
        and os.getenv("GEMINI_API_KEY" if m == MODEL else "OPENROUTER_API_KEY")
    ]
    if not needed and not any(m.opponent_id for m in e.home_results + e.away_results):
        return
    async with httpx.AsyncClient(timeout=22) as client:
        facts = await live_facts(client, e, forecast, summary, path)
        if datetime.now(UTC) >= e.fixture.kickoff:
            return

        with closing(sqlite3.connect(path)) as db, db:
            db.execute(
                """INSERT OR IGNORE INTO football_snapshots VALUES (?,?,?,?)""",
                (
                    e.fixture.id,
                    stage,
                    e.collected_at.isoformat(),
                    json.dumps(facts, allow_nan=False),
                ),
            )

        async def record(model: str) -> None:
            try:
                async with asyncio.timeout(26):
                    pick, probabilities, preview = await decide(
                        client, model, facts, report=True
                    )
                now = datetime.now(UTC)
                if now < e.fixture.kickoff:
                    save(
                        path,
                        [
                            Entry(
                                fixture=e.fixture,
                                variant=stage,
                                model=model,
                                created=now,
                                facts={
                                    "input": facts,
                                    "match_evidence": e.model_dump(
                                        mode="json",
                                        exclude={
                                            "home_history",
                                            "away_history",
                                            "polymarket",
                                        },
                                    ),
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
                LOG.warning(
                    "Independent forecast failed for %s %s (%s)",
                    e.fixture.id,
                    model,
                    type(exc).__name__,
                )

        await asyncio.gather(*(record(m) for m in needed))
