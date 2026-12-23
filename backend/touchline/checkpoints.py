"""Append-only local forecasts for fixtures that the user has already analyzed."""

import asyncio
import logging
from datetime import UTC, datetime

from starlette.concurrency import run_in_threadpool

from .benchmarks import Entry, phase, save
from .live_picks import record_live
from .predict import baseline, predict
from .schemas import Fixture

LOG = logging.getLogger(__name__)


def record(path, evidence, forecast):
    now = datetime.now(UTC)
    fixture = evidence.fixture
    if not forecast or now >= fixture.kickoff:
        return
    entries = []
    for name, f in ((forecast.model, forecast), ("Recent form", baseline(evidence))):
        if not f or name not in ("Touchline v2", "Touchline v3", "Recent form"):
            continue
        entries.append(
            Entry(
                fixture=fixture,
                model=name,
                variant=phase(fixture, evidence.collected_at),
                created=now,
                pick=f.most_likely,
                probabilities=f.model_dump(include={"home", "draw", "away"}),
                facts={
                    "forecast": f.model_dump(),
                    "snapshot": evidence.collected_at.isoformat(),
                },
            )
        )
    save(path, entries)


def due(store, now):
    with store.connection() as db:
        rows = db.execute(
            """SELECT fixture_id,json_extract(payload,'$.fixture'),group_concat(variant)
            FROM predictions WHERE model='Recent form' AND kickoff>? GROUP BY fixture_id""",
            (now.isoformat(),),
        ).fetchall()
    for _, payload, stages in rows:
        fixture = Fixture.model_validate_json(payload)
        if phase(fixture, now) not in stages.split(","):
            yield fixture


def refresh(store, feed):
    for original in due(store, datetime.now(UTC)):
        try:
            if store.active(original.id):
                continue
            fixture, summary = feed.get_fixture(original.id)
            now = datetime.now(UTC)
            if (
                fixture.state != "scheduled"
                or fixture.kickoff <= now
                or fixture.kickoff != original.kickoff
                or fixture.home.id != original.home.id
                or fixture.away.id != original.away.id
            ):
                continue
            evidence = feed.evidence(fixture, summary, now)
            forecast = predict(evidence, store.path)
            record(store.path, evidence, forecast)
            if forecast and datetime.now(UTC) < fixture.kickoff:
                asyncio.run(
                    record_live(store.path, evidence, forecast, summary, allow_ai=False)
                )
        except Exception:
            LOG.exception("Could not refresh fixture %s", original.id)


async def monitor(store, feed):
    while True:
        try:
            await run_in_threadpool(refresh, store, feed)
        except Exception:
            LOG.exception("Checkpoint scan failed")
        await asyncio.sleep(60)
