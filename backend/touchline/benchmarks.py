"""Append-only prediction records and separately verified regulation scores."""

import json
import logging
import os
import sqlite3
import sys
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Literal

from pydantic import AwareDatetime, BaseModel, TypeAdapter, model_validator

from .feed import EspnFeed, ProviderError
from .picks import MUSE, OPENROUTER_MODEL, Probabilities
from .schemas import Evidence, Fixture, Side

LOG = logging.getLogger(__name__)


class Entry(BaseModel):
    fixture: Fixture
    model: Literal[
        "gemini-decision-1", "meta/muse-ember-1.1", "meta/muse-ember-1.1:free",
        "nvidia/nemotron-3.5-super-vl:free", "Poisson", "Touchline v2", "Touchline v3", "Recent form",
    ]
    variant: Literal["original", "independent", "enriched", "live", "baseline", "early", "48h", "24h", "6h", "60m", "10m"]
    created: AwareDatetime
    pick: Side
    probabilities: Probabilities | None
    facts: dict

    @model_validator(mode="after")
    def validate_entry(self):
        if (self.model == "Poisson") != (self.variant == "baseline"):
            raise ValueError("Baseline mismatch")
        if self.created >= self.fixture.kickoff and self.variant not in ("independent", "enriched"):
            raise ValueError("Late prediction")
        if self.probabilities is None:
            if self.variant != "original" or self.model != MUSE:
                raise ValueError("Missing probabilities")
        elif getattr(self.probabilities, self.pick) != max(self.probabilities.model_dump().values()):
            raise ValueError("Choice mismatch")
        return self


def phase(fixture: Fixture, now: datetime) -> str:
    minutes = (fixture.kickoff-now).total_seconds()/60
    for threshold, label in [(10,"10m"),(60,"60m"),(360,"6h"),(1440,"24h"),(2880,"48h")]:
        if minutes<=threshold:
            return label
    return "early"


def initialize(path: Path) -> None:
    with closing(sqlite3.connect(path)) as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS football_snapshots (
                fixture_id TEXT, stage TEXT, snapshot TEXT, facts TEXT CHECK(json_valid(facts)),
                PRIMARY KEY(fixture_id,stage)
            );
            CREATE TABLE IF NOT EXISTS predictions (
                fixture_id TEXT NOT NULL, variant TEXT NOT NULL, model TEXT NOT NULL,
                kickoff TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
                PRIMARY KEY(fixture_id, variant, model)
            );
            CREATE INDEX IF NOT EXISTS predictions_kickoff ON predictions(kickoff);
            CREATE TABLE IF NOT EXISTS regulation_scores (
                fixture_id TEXT PRIMARY KEY, home INTEGER NOT NULL CHECK(home>=0),
                away INTEGER NOT NULL CHECK(away>=0), verified_at TEXT NOT NULL
            );
        """)


def save(path: Path, entries: list[Entry]) -> int:
    with closing(sqlite3.connect(path, timeout=10)) as db, db:
        db.executemany(
            """
            INSERT INTO predictions VALUES (?,?,?,?,?)
            ON CONFLICT(fixture_id,variant,model) DO NOTHING
        """,
            [
                (
                    r.fixture.id,
                    r.variant,
                    r.model,
                    r.fixture.kickoff.astimezone(UTC).isoformat(),
                    r.model_dump_json(),
                )
                for r in entries
            ],
        )
        return db.total_changes


def results(path: Path, fixture_id: str | None = None) -> list[dict]:
    with closing(sqlite3.connect(path)) as db:
        rows = db.execute(
            """
            SELECT json_remove(p.payload,'$.facts'), s.home, s.away,
                   CASE WHEN ? IS NOT NULL AND (p.model IN (?, ?, ?) OR p.variant IN ('live','early','48h','24h','6h','60m','10m')) THEN json_extract(p.payload,'$.facts') END
            FROM predictions p LEFT JOIN regulation_scores s USING(fixture_id)
            WHERE (? IS NULL OR p.fixture_id=?) ORDER BY p.kickoff DESC, p.fixture_id, p.variant, p.model
        """,
            (fixture_id, MUSE, OPENROUTER_MODEL, "nvidia/nemotron-3.5-super-vl:free", fixture_id, fixture_id),
        ).fetchall()
        snapshots = {stage: json.loads(raw) for stage,raw in db.execute(
            "SELECT stage,facts FROM football_snapshots WHERE fixture_id=?", (fixture_id,)
        )} if fixture_id else {}
    output = []
    for payload, home, away, detail in rows:
        r = json.loads(payload)
        f = r.pop("fixture")
        if detail:
            saved = json.loads(detail)
            facts = saved.get("input", saved)
            if r["model"] in ("Touchline v2", "Touchline v3"):
                research = snapshots.get(r["variant"],{})
                if research.get("snapshot_time") == saved.get("snapshot"):
                    facts = research
                    r["quality"] = {
                        side: {"xg":data["performance"]["for"]["mean_xg"],
                               "xga":data["performance"]["against"]["mean_xg"],
                               "coverage":data["performance"]["for"]["xg_matches"],
                               "conceded_coverage":data["performance"]["against"]["xg_matches"],
                               "rest":data["rest_days"],"starters":len(data["confirmed_lineup"])}
                        for side,data in facts["observations"].items() if side in ("home","away")
                    }
            observations = facts.get("observations", {})
            if saved.get("match_evidence"):
                snapshot = Evidence.model_validate(saved["match_evidence"])
                if snapshot.fixture.id == f["id"] and snapshot.collected_at <= datetime.fromisoformat(r["created"]):
                    r["match_evidence"] = snapshot.model_dump(
                        mode="json", exclude={"home_history", "away_history", "polymarket"},
                    )
            r["preview"] = saved.get("preview")
            r["form"] = {
                side: observations.get(side, {}).get(
                    "recent_results", facts.get("recent_regulation_results", {}).get(side, [])
                )
                for side in ("home", "away")
            }
            r["meetings"] = len(facts.get("history", {}).get("head_to_head", []))
            r["weather"] = bool(facts.get("venue_weather", {}).get("weather"))
        actual = None if home is None else "home" if home > away else "away" if away > home else "draw"
        output.append(
            dict(
                **r,
                id=f["id"],
                home=f["home"]["name"],
                away=f["away"]["name"],
                home_logo=f["home"].get("logo"),
                away_logo=f["away"].get("logo"),
                kickoff=f["kickoff"],
                competition=f["competition"],
                retrospective=datetime.fromisoformat(r["created"]) >= datetime.fromisoformat(f["kickoff"]),
                score=None if actual is None else f"{home}–{away}",
                hit=None if actual is None else actual == r["pick"],
            )
        )
    return output


def settle(path: Path, feed: EspnFeed) -> None:
    now = datetime.now(UTC)
    with closing(sqlite3.connect(path)) as db:
        pending = db.execute(
            """
            SELECT DISTINCT json_extract(payload,'$.fixture') FROM predictions
            WHERE kickoff < ? AND fixture_id NOT IN (SELECT fixture_id FROM regulation_scores)
        """,
            ((now - timedelta(minutes=90)).isoformat(),),
        ).fetchall()
        for (payload,) in pending:
            fixture = Fixture.model_validate_json(payload)
            try:
                current, summary = feed.get_fixture(fixture.id)
                if (current.home.id, current.away.id, current.kickoff) != (
                    fixture.home.id,
                    fixture.away.id,
                    fixture.kickoff,
                ):
                    LOG.warning("Schedule or participants changed for %s", fixture.id)
                    continue
                game = summary["header"]["competitions"][0]
                status = game["status"]["type"]
                if not status.get("completed") or status.get("name") != "STATUS_FULL_TIME":
                    continue
                scores = {t["homeAway"]: int(t["score"]) for t in game["competitors"]}
                with db:
                    db.execute(
                        "INSERT OR IGNORE INTO regulation_scores VALUES (?,?,?,?)",
                        (fixture.id, scores["home"], scores["away"], now.isoformat()),
                    )
            except (ProviderError, KeyError, ValueError, TypeError, IndexError) as exc:
                LOG.warning("Pending score for %s (%s)", fixture.id, type(exc).__name__)


if __name__ == "__main__":
    database = Path(os.environ["DATABASE_PATH"])
    entries = TypeAdapter(list[Entry]).validate_json(sys.stdin.buffer.read())
    initialize(database)
    print("Inserted", save(database, entries))
    with closing(EspnFeed()) as provider:
        settle(database, provider)
    print("Records", len(results(database)))
