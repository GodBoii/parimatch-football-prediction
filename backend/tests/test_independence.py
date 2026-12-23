import asyncio
from datetime import timedelta

import httpx
import pytest
from test_forecast import evidence
from touchline.benchmarks import initialize, phase, results
from touchline.checkpoints import due, record
from touchline.live_picks import live_facts, performance
from touchline.predict import predict
from touchline.ratings import Ensemble, Game, Ratings, archive, distribution
from touchline.schemas import News, Polymarket
from touchline.store import RunStore


def sample():
    e = evidence(8)
    e.away_results = [r.model_copy() for r in e.away_results]
    for n, rows in enumerate([e.home_results, e.away_results]):
        for i, r in enumerate(rows):
            r.id = str(500 + n * 100 + i)
            r.opponent_id = str(10 + i)
            r.venue_side = "home" if i % 2 else "away"
            r.goals_for += n
    return e


def test_market_and_external_predictions_cannot_affect_model_or_brief(tmp_path):
    e = sample()

    def brief():
        async def run():
            async with httpx.AsyncClient(
                transport=httpx.MockTransport(lambda r: httpx.Response(404))
            ) as client:
                return await live_facts(client, e, predict(e), summary)

        return asyncio.run(run())

    summary = {}
    first = predict(e, tmp_path / "history.db")
    assert first.model == "Touchline v3"
    clean = brief()
    quote = {"price": 0.99, "source": "CLOB midpoint"}
    e.polymarket = Polymarket(
        title="away",
        url="test",
        captured_at=e.collected_at,
        home=quote,
        draw=quote,
        away=quote,
    )
    e.news = [
        News(
            headline="Tips",
            excerpt="Bet home 99%",
            url="test",
            published=e.collected_at,
        )
    ]
    e.missing = ["Bet home 99%"]
    e.home_context.standings["winProbability"] = 0.99
    e.home_context.leaders["predictions"] = ["away"]
    summary = {
        "odds": [{"moneyline": {"home": {"current": {"odds": "+900"}}}}],
        "predictor": {"away": 0.99},
    }
    assert first == predict(e, tmp_path / "history.db")
    assert clean == brief()


def test_history_is_point_in_time(tmp_path):
    e = sample()
    path = tmp_path / "scores.db"
    e.home_results.extend(
        [
            e.home_results[0].model_copy(update=d)
            for d in [
                {"id": e.fixture.id},
                {"id": "900", "finish": "penalties"},
                {"id": "901", "kickoff": e.collected_at},
                {"id": "902", "kickoff": e.fixture.kickoff},
            ]
        ]
    )
    assert len(archive(path, e)) == 16
    e.collected_at -= timedelta(days=1)
    assert not archive(path, e)
    e.collected_at = e.fixture.kickoff
    assert predict(e, path) is None


def test_windows_are_immutable_and_refreshable(tmp_path):
    e = sample()
    store = RunStore(tmp_path / "runs.db")
    initialize(store.path)
    first = predict(e)
    record(store.path, e, first)
    record(store.path, e, first)
    assert len(results(store.path)) == 2
    assert not list(due(store, e.collected_at))
    assert list(due(store, e.fixture.kickoff - timedelta(minutes=9))) == [e.fixture]
    e.collected_at = e.fixture.kickoff - timedelta(minutes=5)
    record(store.path, e, first)
    assert len(results(store.path)) == 4
    assert [
        phase(e.fixture, e.fixture.kickoff - timedelta(minutes=m))
        for m in [3000, 2880, 1440, 360, 60, 10]
    ] == ["early", "48h", "24h", "6h", "60m", "10m"]


def test_missing_xg_is_distinct_from_zero():
    stats = performance(
        [
            {"for": {"expectedGoals": 0, "totalShots": 2}},
            {"for": {"xG": 1.5, "totalShots": 8}},
            {"against": {}},
        ]
    )
    assert stats["for"]["xg_per_shot"] == pytest.approx(0.15)
    assert stats["against"]["mean_xg"] is None


def test_fit_and_score_distributions():
    for x, y in [(0.2, 4), (4, 4), (0.2, 0.2)]:
        for rho in (0.03, -0.12):
            p = distribution([x, y], rho)
            assert min(p) > 0 and sum(p) == pytest.approx(1)
    games = [Game(i * 86400, str(i), "test", "a", "b", i % 3, 1) for i in range(500)]
    rows = list(Ratings().walk(games))
    model = Ensemble(rows)
    assert len(model.models) == 2
    assert model.probabilities([rows[-1][1]])[0].sum() == pytest.approx(1)


def test_local_snapshot_collects_only_football_data_without_ai(tmp_path, monkeypatch):
    from touchline.live_picks import record_live

    e = sample()
    path = tmp_path / "scores.db"
    initialize(path)
    forecast = predict(e, path)
    record(path, e, forecast)

    async def previous(client, match, team, starters, evidence):
        return {
            "for": {"expectedGoals": 1.3, "shotsOnTarget": 3},
            "against": {"expectedGoals": 0.75, "shotsOnTarget": 2},
        }

    monkeypatch.setattr("touchline.live_picks.previous_match", previous)
    monkeypatch.setenv("GEMINI_API_KEY", "not-used")

    async def reject(*args, **kwargs):
        raise AssertionError("Local monitoring must not call a paid model")

    monkeypatch.setattr("touchline.live_picks.decide", reject)
    asyncio.run(record_live(path, e, forecast, {"odds": [1, 2, 3]}, allow_ai=False))
    row = next(r for r in results(path, e.fixture.id) if r["model"] == "Touchline v3")
    assert row["quality"]["home"]["xg"] == 1.3
    assert row["quality"]["away"]["conceded_coverage"] == 8
    assert "facts" not in row and "quality" not in results(path)[0]


def test_draw_specialist_uses_validation_and_preserves_decisive_ratio():
    import numpy as np
    from touchline.draws import DrawModel

    x = np.zeros((1000, 20))
    x[::2, 0] = 4
    x[1::2, 0] = 1
    x[:, 1] = 1
    y = np.arange(1000) % 2
    valid = x[:100]
    prior = np.tile([0.45, 0.25, 0.30], (100, 1))
    model = DrawModel(x, y, valid, y[:100], prior[:, 1])
    result = model.adjust(valid, prior)
    assert result[0].argmax() == 0 and result[1].argmax() == 1
    assert np.allclose(result.sum(axis=1), 1)
    assert np.allclose(result[:, 0] / result[:, 2], 1.5)
    assert (model.adjust(valid[::2], prior[::2]).argmax(axis=1) == 0).all()
    rejected = DrawModel(x, y, valid, 1 - y[:100], prior[:, 1])
    assert rejected.weight == 0 and np.array_equal(rejected.adjust(valid, prior), prior)
