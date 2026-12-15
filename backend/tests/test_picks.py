from datetime import UTC, datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock

from pydantic import ValidationError
from touchline.benchmarks import Entry, initialize, results, save, settle
from touchline.live_picks import price_history
from touchline.picks import MODEL, Probabilities, independent
from touchline.schemas import Fixture, Team


class PredictionTests(TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "sample.sqlite3"
        initialize(self.path)
        kickoff = datetime.now(UTC) - timedelta(days=1)
        self.fixture = Fixture(
            id="123",
            home=Team(id="1", name="Home", abbreviation="H"),
            away=Team(id="2", name="Away", abbreviation="A"),
            competition="League",
            competition_key="test",
            season=2026,
            kickoff=kickoff,
            state="scheduled",
            source_url="https://example.org",
        )
        self.row = Entry(
            fixture=self.fixture,
            variant="independent",
            created=kickoff - timedelta(hours=1),
            pick="draw",
            model=MODEL,
            probabilities=Probabilities(home=0.3, draw=0.5, away=0.2),
            facts={"private": 1},
        )

    def test_replay_and_pending_are_distinct_and_private_inputs_stay_private(self):
        replay = Entry.model_validate(
            {**self.row.model_dump(), "created": datetime.now(UTC), "variant": "enriched"}
        )
        self.assertEqual(save(self.path, [self.row, replay]), 2)
        self.assertEqual(save(self.path, [self.row]), 0)
        rows = results(self.path, "123")
        self.assertEqual({r["retrospective"] for r in rows}, {False, True})
        self.assertTrue(all("facts" not in r and r["hit"] is None for r in rows))
        self.assertEqual(results(self.path, "124"), [])

    def test_settle_accepts_only_matching_regulation_scores(self):
        save(self.path, [self.row])
        feed = Mock()
        game = {
            "status": {"type": {"name": "STATUS_FINAL_PEN", "completed": True}},
            "competitors": [{"homeAway": side, "score": "2"} for side in ("home", "away")],
        }
        summary = {"header": {"competitions": [game]}}
        feed.get_fixture.return_value = self.fixture, summary
        settle(self.path, feed)
        self.assertIsNone(results(self.path)[0]["hit"])
        game["status"]["type"]["name"] = "STATUS_FULL_TIME"
        feed.get_fixture.return_value = self.fixture.model_copy(update={"home": self.fixture.away}), summary
        settle(self.path, feed)
        self.assertIsNone(results(self.path)[0]["hit"])
        feed.get_fixture.return_value = self.fixture, summary
        settle(self.path, feed)
        self.assertTrue(results(self.path)[0]["hit"])

    def test_invalid_probabilities_and_late_live_picks_rejected(self):
        with self.assertRaises(ValidationError):
            Probabilities(home=0.6, draw=0.5, away=0.1)
        with self.assertRaises(ValidationError):
            Entry.model_validate({**self.row.model_dump(), "variant": "live", "created": datetime.now(UTC)})

    def test_software_forecasts_removed_and_price_history_separate(self):
        self.assertEqual(
            independent(
                {
                    "home": "A",
                    "poisson_90_minute_baseline": {"home": 0.8},
                    "prediction_market_snapshot": {"market": 1},
                }
            ),
            {"home": "A"},
        )
        prices = price_history({"odds": [{"moneyline": {"draw": {"open": {"odds": "+250"}}}}]})
        self.assertEqual(prices[0]["odds"]["draw"]["open"], "+250")
