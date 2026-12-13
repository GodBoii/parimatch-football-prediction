import json
from datetime import timedelta
from threading import Event
from time import monotonic
from unittest import TestCase
from unittest.mock import patch

import httpx
from test_forecast import FIXTURE, evidence

from touchline.analyst import explain
from touchline.feed import EspnFeed, squad_context
from touchline.match_sources import (
    polymarket_context,
    sportmonks_coaches,
    weather_at_kickoff,
)
from touchline.predict import predict
from touchline.schemas import ToolActivity, VenueContext


class MatchSourceTests(TestCase):
    def test_polymarket_matches_both_teams_and_kickoff_and_reads_yes_token(self):
        fixture = FIXTURE.model_copy(update={
            "home": FIXTURE.home.model_copy(update={"name": "Alavés"}),
            "away": FIXTURE.away.model_copy(update={"name": "Espanyol"}),
        })
        good = {
            "slug": "home-away", "title": "Deportivo Alavés vs. RCD Espanyol de Barcelona",
            "startTime": fixture.kickoff.isoformat(),
        }
        midpoint_requests = []

        def route(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/public-search":
                return httpx.Response(200, json={"events": [
                    {**good, "slug": "reversed", "title": "Espanyol vs. Alavés"},
                    {**good, "slug": "reserve", "title": "Alavés vs. Espanyol B"},
                    {**good, "slug": "wrong-day", "startTime": "2030-05-02T19:00:00Z"},
                    good,
                ]})
            if request.url.path == "/events/slug/home-away":
                markets = [
                    {
                        "groupItemTitle": label, "sportsMarketType": "moneyline", "closed": False,
                        "acceptingOrders": True, "gameStartTime": fixture.kickoff.isoformat(),
                        "outcomes": '["No", "Yes"]', "clobTokenIds": json.dumps(["1", token]),
                        "outcomePrices": json.dumps([0.7, price]),
                    }
                    for label, token, price in [
                        ("Deportivo Alavés", "2", 0.5), ("Draw", "3", 0.3), ("Espanyol", "4", 0.2),
                    ]
                ]
                return httpx.Response(200, json={**good, "active": True, "closed": False, "markets": markets})
            self.assertEqual(request.url.path, "/midpoints")
            self.assertEqual(request.method, "POST")
            self.assertEqual(json.loads(request.content), [{"token_id": token} for token in ("2", "3", "4")])
            midpoint_requests.append(request)
            return httpx.Response(200, json={"2": "0.55", "3": "invalid", "4": "0.15"})

        with httpx.Client(transport=httpx.MockTransport(route)) as client:
            market = polymarket_context(client, fixture)
        self.assertIsNotNone(market)
        self.assertEqual((market.home.price, market.draw.price, market.away.price), (0.55, 0.3, 0.15))
        self.assertEqual(market.draw.source, "Gamma indicative price")
        self.assertEqual(len(midpoint_requests), 1)

    def test_weather_selects_kickoff_hour_and_ignores_city_in_wrong_country(self):
        def route(request: httpx.Request) -> httpx.Response:
            if request.url.host.startswith("geocoding-"):
                return httpx.Response(200, json={"results": [
                    {"name": "London", "country": "Canada", "latitude": 42.98, "longitude": -81.23},
                    {"name": "London", "country": "United Kingdom", "admin1": "England", "latitude": 51.5, "longitude": -0.12},
                ]})
            self.assertEqual(request.url.params["latitude"], "51.5")
            return httpx.Response(200, json={"hourly": {
                "time": ["2030-05-01T18:00", "2030-05-01T19:00"], "temperature_2m": [20, 18],
                "precipitation_probability": [70, 170], "wind_speed_10m": [22, -4], "wind_gusts_10m": [21, 34],
            }})

        with httpx.Client(transport=httpx.MockTransport(route)) as client:
            weather = weather_at_kickoff(client, FIXTURE, VenueContext(city="London", country="England"))
        self.assertIsNotNone(weather)
        self.assertEqual((weather.precision, weather.forecast_hour, weather.temperature_c), ("city", FIXTURE.kickoff, 18))
        self.assertIsNone(weather.precipitation_probability)
        self.assertIsNone(weather.wind_kmh)
        self.assertEqual(weather.wind_gusts_kmh, 34)

    def test_sportmonks_coaches_are_attributed_by_participant_id(self):
        payload = {"data": [{
            "starting_at_timestamp": int(FIXTURE.kickoff.timestamp()),
            "participants": [
                {"id": 22, "name": "Away FC", "meta": {"location": "away"}},
                {"id": 17, "name": "Home", "meta": {"location": "home"}},
            ],
            "coaches": [
                {"display_name": "Example Away Coach", "meta": {"participant_id": 22}},
                {"display_name": "Example Home Coach", "meta": {"participant_id": 17}},
                {"display_name": "Unassigned Coach"},
            ],
        }]}
        with (
            httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=payload))) as client,
            patch.dict("os.environ", {"SPORTMONKS_API_TOKEN": "test-key"}),
        ):
            coaches = sportmonks_coaches(client, FIXTURE)
        self.assertEqual(coaches, {"home": "Example Home Coach", "away": "Example Away Coach"})

    def test_weather_uses_turin_instead_of_the_smaller_torino(self):
        def route(request: httpx.Request) -> httpx.Response:
            if request.url.host.startswith("geocoding-"):
                self.assertEqual(request.url.params["name"], "Turin, Italy")
                return httpx.Response(200, json={"results": [
                    {"name": "Torino", "country": "Italy", "latitude": 44.89, "longitude": 11.99, "population": 14},
                    {"name": "Turin", "country": "Italy", "latitude": 45.07, "longitude": 7.69, "population": 847287},
                    {"name": "Turin", "country": "Italy", "latitude": 45.21, "longitude": 7.73, "population": 57},
                ]})
            self.assertEqual(request.url.params["longitude"], "7.69")
            return httpx.Response(200, json={"hourly": {"time": ["2030-05-01T19:00"], "temperature_2m": [18]}})

        with httpx.Client(transport=httpx.MockTransport(route)) as client:
            weather = weather_at_kickoff(client, FIXTURE, VenueContext(city="Torino", country="Italy"))
        self.assertIsNotNone(weather)
        self.assertEqual((weather.location, weather.latitude, weather.longitude), ("Torino", 45.07, 7.69))

    def test_local_analysis_runs_all_tools_when_a_model_key_is_present(self):
        snapshot = evidence(8)
        forecast = predict(snapshot)
        updates = []
        with (
            patch.dict("os.environ", {"TOUCHLINE_ANALYSIS_MODE": "local", "OPENROUTER_API_KEY": "test-key"}),
            patch("touchline.analyst.Agent") as agent,
        ):
            report, status = explain(snapshot, forecast, "local-test", updates.append)
        agent.assert_not_called()
        self.assertEqual(status, "local")
        self.assertIsNotNone(report)
        self.assertEqual(
            {event.name for event in updates if isinstance(event, ToolActivity) and event.status == "completed"},
            {"get_forecast", "get_recent_results", "get_squad_context", "get_team_history", "get_venue_weather", "get_polymarket_context"},
        )

    def test_lineups_must_match_team_side_and_have_distinct_starters(self):
        starters = [{"starter": True, "athlete": {"id": str(i), "displayName": f"Player {i}"}} for i in range(1, 12)]
        home = {"homeAway": "home", "team": {"id": FIXTURE.home.id}, "roster": starters}
        away = {"homeAway": "away", "team": {"id": FIXTURE.away.id}, "roster": [*starters[:-1], starters[0]]}
        wrong_team = {"homeAway": "away", "team": {"id": "54"}, "roster": starters}
        home_lineup, away_lineup, _ = squad_context({"rosters": [wrong_team, home, away]}, FIXTURE, FIXTURE.kickoff)
        self.assertEqual(len(home_lineup), 11)
        self.assertEqual(away_lineup, [])
        wrong_home = home | {"homeAway": "away"}
        self.assertEqual(squad_context({"rosters": [wrong_home]}, FIXTURE, FIXTURE.kickoff)[0], [])

    def test_late_archive_does_not_block_recent_form(self):
        release = Event()
        archive_started = Event()
        client = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(503)))
        feed = EspnFeed(client)

        def schedule(team_id: str, year: int, _window: int) -> list[dict]:
            if year == FIXTURE.season - 2:
                archive_started.set()
                release.wait(3)
                return []
            if year != FIXTURE.season:
                return []
            return [
                {
                    "id": f"{team_id}{day:02}", "date": (FIXTURE.kickoff - timedelta(days=day)).isoformat(),
                    "league": {"slug": FIXTURE.competition_key},
                    "competitions": [{
                        "status": {"type": {"name": "STATUS_FULL_TIME"}},
                        "competitors": [
                            {"id": team_id, "homeAway": "home", "score": "2"},
                            {"id": "3", "homeAway": "away", "score": "1", "team": {"displayName": "Opponent"}},
                        ],
                    }],
                }
                for day in range(1, 9)
            ]

        try:
            with patch.object(feed, "schedule", side_effect=schedule), patch("touchline.feed.ARCHIVE_TIMEOUT", 0.15):
                started = monotonic()
                snapshot = feed.evidence(FIXTURE, {"standings": "invalid"}, FIXTURE.kickoff - timedelta(hours=1))
                elapsed = monotonic() - started
            self.assertTrue(archive_started.is_set())
            self.assertLess(elapsed, 2)
            self.assertEqual((len(snapshot.home_results), len(snapshot.away_results)), (8, 8))
            self.assertIn(FIXTURE.season - 2, snapshot.home_history.unavailable_seasons)
            self.assertIsNotNone(predict(snapshot))
        finally:
            release.set()
            feed.close()
