import asyncio
import logging
import os
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime
from pathlib import Path
from time import monotonic
from typing import Annotated, get_args
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import BackgroundTasks, FastAPI, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from . import benchmarks, checkpoints
from .analyst import explain
from .feed import EspnFeed, ProviderError
from .live_picks import record_live
from .predict import MIN_RESULTS, predict
from .schemas import (
    ActiveRun,
    FinishedRun,
    MatchList,
    ModelComparison,
    ModelUsage,
    Polymarket,
    Stage,
    ToolActivity,
    ToolName,
)
from .store import Run, RunStore

LOGGER = logging.getLogger(__name__)
TOOL_COUNT = len(get_args(ToolName))


async def refresh_scores(store: RunStore, feed: EspnFeed) -> None:
    while True:
        try:
            await run_in_threadpool(benchmarks.settle, store.path, feed)
        except Exception:
            LOGGER.exception("Score refresh failed")
        await asyncio.sleep(1800)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.feed = EspnFeed()
    app.state.store = RunStore(Path(os.environ.get("DATABASE_PATH", "data/touchline.sqlite3")))
    benchmarks.initialize(app.state.store.path)
    monitor = asyncio.create_task(checkpoints.monitor(app.state.store, app.state.feed))
    refresh = asyncio.create_task(refresh_scores(app.state.store, app.state.feed))
    try:
        yield
    finally:
        refresh.cancel()
        monitor.cancel()
        await asyncio.gather(monitor, refresh, return_exceptions=True)
        await run_in_threadpool(app.state.feed.close)


app = FastAPI(title="Touchline", lifespan=lifespan)


class RunRequest(BaseModel):
    fixture_id: str = Field(pattern=r"^[0-9]{1,16}$")


def analyze(run: ActiveRun, summary: dict, feed: EspnFeed, store: RunStore) -> None:
    last_saved = float("-inf")
    comparison: ModelComparison | None = None

    def stage(value: Stage) -> None:
        nonlocal run, last_saved
        run = run.model_copy(update={"status": "running", "stage": value})
        store.save(run)
        last_saved = monotonic()

    base = {"id": run.id, "fixture": run.fixture, "created_at": run.created_at}

    def record_update(update: str | ToolActivity | ModelUsage | ModelComparison) -> None:
        nonlocal run, last_saved, comparison
        if isinstance(update, ModelComparison):
            comparison = update
            return
        tools_finished = False
        if isinstance(update, str):
            run = run.model_copy(update={"analysis": run.analysis + update})
        elif isinstance(update, ToolActivity):
            tools = {tool.id: tool for tool in run.tools}
            tools[update.id] = update
            run = run.model_copy(update={"tools": list(tools.values())})
            tools_finished = len(tools) == TOOL_COUNT and all(tool.status != "running" for tool in tools.values())
        else:
            run = run.model_copy(update={"usage": update})
        now = monotonic()
        if tools_finished or now - last_saved >= 0.2:
            store.save(run)
            last_saved = now
    try:
        stage("fixture")
        fixture = run.fixture
        as_of = datetime.now(UTC)
        if fixture.state != "scheduled" or fixture.kickoff <= as_of:
            store.save(FinishedRun(**base, status="failed", stage=run.stage, message="This fixture is no longer available for pre-match analysis."))
            return

        stage("evidence")
        evidence = feed.evidence(fixture, summary, as_of)
        if datetime.now(UTC) >= fixture.kickoff:
            store.save(FinishedRun(
                **base, status="failed", stage=run.stage,
                message="Kickoff passed while collecting evidence. A pre-match forecast was unavailable.",
            ))
            return
        stage("forecast")
        forecast = predict(evidence, store.path)
        if datetime.now(UTC) >= fixture.kickoff:
            store.save(FinishedRun(**base, status="failed", stage=run.stage,
                                   message="Kickoff passed before the forecast was ready."))
            return
        checkpoints.record(store.path, evidence, forecast)
        run = run.model_copy(update={"evidence": evidence, "forecast": forecast})
        stage("analysis")
        if evidence.home_results or evidence.away_results:
            try:
                asyncio.run(record_live(store.path, evidence, forecast, summary,
                                        allow_ai=os.getenv("TOUCHLINE_MATCH_PICKS") == "1"))
            except Exception:
                LOGGER.exception("Could not record independent predictions for %s", fixture.id)
        if forecast is None:
            if any(r["variant"] in ("live", benchmarks.phase(fixture, as_of)) for r in benchmarks.results(store.path, fixture.id)):
                store.save(FinishedRun(**base, status="completed", stage=run.stage, evidence=evidence,
                                       report_status="unavailable"))
                return
            store.save(FinishedRun(
                **base, status="insufficient", stage=run.stage, evidence=evidence, report_status="unavailable",
                message=f"The model needs at least {MIN_RESULTS} completed regulation-time matches per team. "
                f"The feed returned {len(evidence.home_results)} for {fixture.home.name} and "
                f"{len(evidence.away_results)} for {fixture.away.name}.",
            ))
            return

        report, report_status = explain(evidence, forecast, run.id, record_update)
        # The independent forecast and all model calls finish before any comparison.
        if datetime.now(UTC) < fixture.kickoff:
            market = feed.comparison(fixture)
            if isinstance(market, Polymarket):
                evidence = evidence.model_copy(update={"polymarket": market})
        store.save(FinishedRun(
            **base, status="completed", stage=run.stage, evidence=evidence, forecast=forecast,
            analysis=run.analysis if report_status == "agno" else "", tools=run.tools, usage=run.usage,
            report=report, report_status=report_status, comparison=comparison,
        ))
    except ProviderError as error:
        store.save(FinishedRun(**base, status="failed", stage=run.stage, message=str(error)))
    except Exception as error:  # noqa: BLE001 - Always release the fixture's active run after a task failure.
        LOGGER.error("Run %s failed during %s (%s)", run.id, run.stage, type(error).__name__)
        store.save(FinishedRun(
            **base, status="failed", stage=run.stage, evidence=run.evidence, forecast=run.forecast, tools=run.tools,
            usage=run.usage, message="Analysis stopped. Select Analyze to retry.",
        ))


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/matches")
def matches(request: Request, day: date, timezone: Annotated[str, Query(max_length=64)] = "Asia/Kolkata") -> MatchList:
    if not 1900 <= day.year <= 2100:
        raise HTTPException(422, "Choose a date between 1900 and 2100.")
    try:
        zone = ZoneInfo(timezone)
    except (ZoneInfoNotFoundError, ValueError) as error:
        raise HTTPException(422, "Use an IANA timezone such as Asia/Kolkata.") from error
    try:
        return MatchList(fixtures=request.app.state.feed.fixtures(day, zone))
    except ProviderError as error:
        raise HTTPException(502, str(error)) from error


@app.get("/predictions")
def predictions(request: Request, fixture_id: Annotated[str | None, Query(pattern=r"^[0-9]{1,16}$")] = None):
    return benchmarks.results(request.app.state.store.path, fixture_id)


@app.get("/runs")
def runs(request: Request, include_evidence: bool = True) -> list[Run]:
    return request.app.state.store.list(include_evidence=include_evidence)


@app.get("/runs/{run_id}")
def run_detail(run_id: UUID, request: Request) -> Run:
    run = request.app.state.store.get(str(run_id))
    if run is None:
        raise HTTPException(404, "Analysis run not found.")
    return run


@app.get("/runs/{run_id}/stream")
async def stream_run(run_id: UUID, request: Request) -> StreamingResponse:
    store: RunStore = request.app.state.store
    run_key = str(run_id)
    first = await run_in_threadpool(store.stream_snapshot, run_key)
    if first is None:
        raise HTTPException(404, "Analysis run not found.")

    async def updates():
        current = first
        previous = ""
        heartbeat = monotonic()
        while current is not None:
            payload, active = current
            if payload != previous:
                yield f"data: {payload}\n\n"
                previous = payload
                heartbeat = monotonic()
            elif monotonic() - heartbeat >= 10:
                yield ": keep-alive\n\n"
                heartbeat = monotonic()
            if not active or await request.is_disconnected():
                break
            await asyncio.sleep(0.25)
            current = await run_in_threadpool(store.stream_snapshot, run_key)

    return StreamingResponse(
        updates(), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )


@app.post("/runs", status_code=202)
def start_run(payload: RunRequest, request: Request, background: BackgroundTasks) -> ActiveRun:
    feed: EspnFeed = request.app.state.feed
    store: RunStore = request.app.state.store
    existing = store.active(payload.fixture_id)
    if existing is not None and existing.fixture.kickoff > datetime.now(UTC):
        return existing
    try:
        fixture, summary = feed.get_fixture(payload.fixture_id)
    except ProviderError as error:
        raise HTTPException(502, str(error)) from error
    if fixture.state != "scheduled" or fixture.kickoff <= datetime.now(UTC):
        raise HTTPException(409, "This fixture is no longer available for pre-match analysis.")
    run, created = store.create(fixture)
    if created:
        background.add_task(analyze, run, summary, feed, store)
    return run
