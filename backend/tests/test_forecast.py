import asyncio
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

import httpx
from agno.agent import RunEvent
from fastapi.testclient import TestClient

from touchline.analyst import explain
from touchline.feed import recent_results
from touchline.main import app
from touchline.predict import predict
from touchline.schemas import (
    Evidence,
    Fixture,
    ModelUsage,
    Player,
    Result,
    Team,
    TeamHistory,
    ToolActivity,
    Weather,
)
from touchline.store import RunStore

KICKOFF = datetime(2030, 5, 1, 19, tzinfo=UTC)
FIXTURE = Fixture(
    id="123", home=Team(id="1", name="Home", abbreviation="HOM"),
    away=Team(id="2", name="Away", abbreviation="AWY"),
    competition="Example league", competition_key="test.1", season=2030,
    kickoff=KICKOFF, state="scheduled", neutral=True,
    source_url="https://www.espn.com/soccer/match/_/gameId/123",
)


def evidence(count: int) -> Evidence:
    results = [
        Result(
            id=str(day), kickoff=KICKOFF - timedelta(days=day + 1), opponent="Opponent",
            competition=FIXTURE.competition, goals_for=2, goals_against=1,
        )
        for day in range(count)
    ]
    return Evidence(
        fixture=FIXTURE, collected_at=KICKOFF - timedelta(hours=1),
        home_results=results, away_results=results,
        home_lineup=[], away_lineup=[], news=[], missing=[],
    )


async def model_events(events):
    for event in events:
        yield event


def rankable_evidence() -> Evidence:
    snapshot = evidence(8)
    snapshot.home_context.coach = "Example Coach"
    snapshot.weather = Weather(
        location="Example Stadium", latitude=0, longitude=0, precision="stadium",
        forecast_hour=KICKOFF, temperature_c=15,
    )
    return snapshot


class ForecastTests(TestCase):
    def test_neutral_match_with_identical_team_form_is_symmetric(self):
        forecast = predict(evidence(8))
        self.assertIsNotNone(forecast)
        self.assertAlmostEqual(forecast.home, forecast.away)
        self.assertAlmostEqual(forecast.home + forecast.draw + forecast.away, 1.0)

    def test_sparse_form_does_not_produce_probabilities(self):
        self.assertIsNone(predict(evidence(4)))

    def test_history_excludes_post_snapshot_and_non_regulation_results(self):
        def event(match_id: str, age_hours: int, status: str) -> dict:
            return {
                "id": match_id,
                "date": (KICKOFF - timedelta(hours=age_hours)).isoformat(),
                "league": {"slug": "test.1", "shortName": "Example league"},
                "competitions": [{
                    "status": {"type": {"name": status}},
                    "competitors": [
                        {"id": "1", "score": {"value": 2}},
                        {"id": "9", "score": {"value": 1}, "team": {"displayName": "Opponent"}},
                    ],
                }],
            }

        history = recent_results([
            event("10", 48, "STATUS_FULL_TIME"),
            event("11", 72, "STATUS_FINAL_PEN"),
            event("12", 1, "STATUS_FULL_TIME"),
            event("123", 96, "STATUS_FULL_TIME"),
        ], FIXTURE, "1", KICKOFF - timedelta(hours=3))
        self.assertEqual([match.id for match in history], ["10"])


class RunStoreTests(TestCase):
    def test_history_includes_runs_beyond_the_recent_window(self):
        with TemporaryDirectory() as directory:
            store = RunStore(Path(directory) / "runs.sqlite3")
            for i in range(51):
                store.create(FIXTURE.model_copy(update={"id": str(i + 1)}))
            self.assertEqual(len(store.list(include_evidence=False)), 51)
            self.assertEqual(len(store.list()), 50)

    def test_resuming_after_restart_keeps_the_already_saved_forecast(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "runs.sqlite3"
            store = RunStore(path)
            run, created = store.create(FIXTURE)
            duplicate, duplicate_created = store.create(FIXTURE)
            self.assertTrue(created)
            self.assertFalse(duplicate_created)
            self.assertEqual(run.id, duplicate.id)
            snapshot = evidence(8)
            forecast = predict(snapshot)
            store.save(run.model_copy(update={"status": "running", "forecast": forecast, "evidence": snapshot}))
            self.assertIsNone(store.list(include_evidence=False)[0].evidence)
            self.assertEqual(store.list()[0].evidence, snapshot)
            restarted = RunStore(path)
            saved = restarted.get(run.id)
            self.assertIsNotNone(saved)
            self.assertEqual(saved.status, "failed")
            self.assertEqual(saved.forecast, forecast)


class AnalysisStreamTests(TestCase):
    def test_compare_mode_saves_same_input_rankings_and_handles_invalid_gemini_output(self):
        snapshot = rankable_evidence()
        requests: list[dict] = []
        probabilities = {"section_1": 0.2, "section_2": 0.8}

        def decisions_api(request: httpx.Request) -> httpx.Response:
            self.assertEqual(str(request.url), "https://generativelanguage.googleapis.com/v1beta/decisions")
            self.assertEqual(request.headers["x-goog-api-key"], "google-test-key")
            requests.append(json.loads(request.content))
            return httpx.Response(200, json={
                "answers": {"relevance": {"type": "choice", "choice": "section_2", "probabilities": probabilities}},
                "usage": {"total_input_tokens": 101, "total_output_tokens": 0},
            })

        def test_http_client(**kwargs):
            return httpx.AsyncClient(transport=httpx.MockTransport(decisions_api), **kwargs)

        with (
            TemporaryDirectory() as directory,
            patch.dict("os.environ", {
                "DATABASE_PATH": str(Path(directory) / "touchline.sqlite3"), "AGNO_SESSIONS_DIR": directory,
                "TOUCHLINE_ANALYSIS_MODE": "compare", "GEMINI_API_KEY": "google-test-key", "OPENROUTER_API_KEY": "llm-test-key",
            }),
            patch("touchline.main.EspnFeed") as feed,
            patch("touchline.analyst.Agent") as agent,
            patch("touchline.analyst.AsyncClient", side_effect=test_http_client),
        ):
            feed.return_value.get_fixture.return_value = (FIXTURE, {})
            feed.return_value.evidence.return_value = snapshot
            with TestClient(app) as client:
                for valid_response in (True, False):
                    with self.subTest(valid_response=valid_response):
                        agent.return_value.arun.return_value = model_events([
                            SimpleNamespace(event=RunEvent.run_content, content='{"order":[1,2]}'),
                            SimpleNamespace(event=RunEvent.run_completed, metrics=None),
                        ])
                        response = client.post("/runs", json={"fixture_id": FIXTURE.id})
                        self.assertEqual(response.status_code, 202)
                        url = f"/runs/{response.json()['id']}"
                        saved = client.get(url).json()
                        streamed = client.get(f"{url}/stream").text

                        self.assertEqual(saved["status"], "completed")
                        self.assertEqual(saved["forecast"], predict(snapshot).model_dump(mode="json"))
                        self.assertEqual(len(saved["tools"]), 6)
                        self.assertEqual(json.loads(streamed.removeprefix("data: ")), saved)
                        self.assertEqual(requests[-1]["model"], "gemini-decision-1")
                        self.assertEqual(requests[-1]["input"], agent.return_value.arun.call_args.args[0])
                        self.assertEqual(saved["comparison"]["openrouter"]["order"], [1, 2])
                        gemini = saved["comparison"]["gemini"]
                        if valid_response:
                            self.assertEqual(gemini["order"], [2, 1])
                            self.assertEqual(gemini["probabilities"], {"1": 0.2, "2": 0.8})
                            self.assertEqual(gemini["usage"]["completion_tokens"], 0)
                        else:
                            self.assertEqual(gemini["reason"], "invalid_response")
                        probabilities.pop("section_1", None)

    def test_model_orders_verified_sections_without_emitting_provider_text(self):
        events = [
            SimpleNamespace(event=RunEvent.reasoning_content_delta, content="private"),
            SimpleNamespace(event=RunEvent.run_content, content='{"order":', reasoning_content="private"),
            SimpleNamespace(event=RunEvent.run_content, content="[2,1]}"),
            SimpleNamespace(event=RunEvent.run_completed, metrics=SimpleNamespace(
                input_tokens=100, output_tokens=42, reasoning_tokens=12,
            )),
        ]
        snapshot = rankable_evidence()
        snapshot.home_context.players = [Player(id="5", name="Season roster entry")]
        chunks: list[str | ModelUsage | ToolActivity] = []
        with (
            TemporaryDirectory() as directory,
            patch.dict("os.environ", {
                "TOUCHLINE_ANALYSIS_MODE": "openrouter", "OPENROUTER_API_KEY": "test-key", "AGNO_SESSIONS_DIR": directory,
            }),
            patch("touchline.analyst.Agent") as agent,
        ):
            agent.return_value.arun.return_value = model_events(events)
            report, status = explain(snapshot, predict(snapshot), "test", chunks.append)

        activities = [chunk for chunk in chunks if isinstance(chunk, ToolActivity)]
        self.assertEqual(len(activities), 12)
        self.assertEqual(len({activity.name for activity in activities if activity.status == "completed"}), 6)
        self.assertEqual([chunk for chunk in chunks if isinstance(chunk, ModelUsage)], [ModelUsage(
            input_tokens=100, completion_tokens=42, reasoning_tokens=12,
        )])
        rendered, = [chunk for chunk in chunks if isinstance(chunk, str)]
        self.assertLess(rendered.index("Kickoff forecast"), rendered.index("Example Coach"))
        self.assertNotIn("private", rendered)
        self.assertNotIn('{"order":', rendered)
        agent.return_value.arun.assert_called_once()
        self.assertNotIn("tools", agent.call_args.kwargs)
        brief = agent.return_value.arun.call_args.args[0]
        self.assertEqual(set(json.loads(brief)), {"forecast", "form", "context"})
        self.assertEqual(set(json.loads(brief)["context"]), {"1", "2"})
        self.assertNotIn("Season roster entry", brief)
        self.assertEqual(status, "agno")
        self.assertIsNone(report)

    def test_partial_model_output_is_replaced_by_one_local_report_through_api(self):
        snapshot = rankable_evidence()
        snapshot.away_history = TeamHistory(
            first_requested_season=2029,
            matches=[Result(
                id="82", kickoff=KICKOFF - timedelta(days=170), opponent="Home", opponent_id=FIXTURE.home.id,
                competition=FIXTURE.competition, goals_for=1, goals_against=3,
            )],
        )
        with (
            TemporaryDirectory() as directory,
            patch.dict("os.environ", {
                "DATABASE_PATH": str(Path(directory) / "touchline.sqlite3"), "AGNO_SESSIONS_DIR": directory,
                "TOUCHLINE_ANALYSIS_MODE": "openrouter", "OPENROUTER_API_KEY": "test-key",
            }),
            patch("touchline.main.EspnFeed") as feed,
            patch("touchline.analyst.Agent") as agent,
        ):
            feed.return_value.get_fixture.return_value = (FIXTURE, {})
            feed.return_value.evidence.return_value = snapshot
            agent.return_value.arun.return_value = model_events([
                SimpleNamespace(event=RunEvent.run_content, content="Incomplete model fragment"),
                SimpleNamespace(event=RunEvent.run_error),
            ])
            with TestClient(app) as client:
                response = client.post("/runs", json={"fixture_id": FIXTURE.id})
                self.assertEqual(response.status_code, 202)
                run_id = response.json()["id"]
                run_url = f"/runs/{run_id}"
                with app.state.store.connection() as db:
                    db.execute("UPDATE runs SET payload = json_remove(payload, '$.message') WHERE id = ?", (run_id,))
                stored = client.get(run_url).json()
                streamed = client.get(f"{run_url}/stream").text

        self.assertEqual(stored["status"], "completed")
        self.assertEqual(stored["report_status"], "fallback")
        self.assertEqual(stored["analysis"], "")
        self.assertEqual(len(stored["tools"]), 6)
        self.assertIn("Home 3–1 Away", " ".join(stored["report"]["drivers"]))
        self.assertEqual(json.loads(streamed.removeprefix("data: ")), stored)

    def test_invalid_model_ranking_uses_local_report(self):
        snapshot = rankable_evidence()
        events = [
            SimpleNamespace(event=RunEvent.run_content, content='{"order":[2,2]}'),
            SimpleNamespace(event=RunEvent.run_completed, metrics=None),
        ]
        with (
            TemporaryDirectory() as directory,
            patch.dict("os.environ", {
                "TOUCHLINE_ANALYSIS_MODE": "openrouter", "OPENROUTER_API_KEY": "test-key", "AGNO_SESSIONS_DIR": directory,
            }),
            patch("touchline.analyst.Agent") as agent,
        ):
            agent.return_value.arun.return_value = model_events(events)
            updates = []
            report, status = explain(snapshot, predict(snapshot), "invalid", updates.append)
        self.assertEqual(status, "fallback")
        self.assertIsNotNone(report)
        self.assertFalse(any(isinstance(update, str) for update in updates))

    def test_model_deadline_cancels_a_stalled_stream(self):
        stopped = False

        async def stalled():
            nonlocal stopped
            try:
                yield SimpleNamespace(event=RunEvent.reasoning_content_delta, content="private")
                await asyncio.sleep(10)
            finally:
                stopped = True

        snapshot = rankable_evidence()
        with (
            TemporaryDirectory() as directory,
            patch.dict("os.environ", {
                "TOUCHLINE_ANALYSIS_MODE": "openrouter", "OPENROUTER_API_KEY": "test-key", "AGNO_SESSIONS_DIR": directory,
            }),
            patch("touchline.analyst.Agent") as agent,
            patch("touchline.analyst.MODEL_TIMEOUT", 0.5),
        ):
            agent.return_value.arun.return_value = stalled()
            report, status = explain(snapshot, predict(snapshot), "stalled", lambda _: None)
        self.assertTrue(stopped)
        self.assertEqual(status, "fallback")
        self.assertIsNotNone(report)

