from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx
from test_forecast import FIXTURE, evidence
from touchline.analyst import fixture_tools
from touchline.benchmarks import Entry, initialize, results, save
from touchline.match_sources import weather_at_kickoff
from touchline.picks import MODEL, Probabilities
from touchline.premier_league import ground_for, staff
from touchline.schemas import Player, VenueContext
from touchline.squad import apply_match_sheet, fpl_reports, season_stats


def test_reports_require_unique_identity_club_and_snapshot_date():
    snapshot = evidence(8)
    now = snapshot.collected_at
    athlete = {"id": "11", "fullName": "Player A", "dateOfBirth": "2001-01-01T00:00Z"}
    row = {
        "team": 3,
        "first_name": "Player",
        "second_name": "A",
        "birth_date": "2001-01-01",
        "news": "Thigh injury",
        "status": "i",
        "news_added": now.isoformat(),
    }
    data = {"teams": [{"id": 3, "name": "Home"}], "elements": [row]}
    assert not fpl_reports(data, "Away", [athlete], now)
    assert not fpl_reports(data, "Home", [athlete, athlete], now)
    assert not fpl_reports(data, "Home", [athlete], now - timedelta(seconds=1))
    team = snapshot.home_context
    team.availability = fpl_reports(data, "Home", [athlete], now)
    team.players = [Player(id="11", name="Player A")]
    roster = {"roster": [{"athlete": athlete, "starter": True}]}
    apply_match_sheet(team, roster, False)
    assert team.players[0].role is None
    apply_match_sheet(team, roster, True)
    facts = fixture_tools(snapshot, None)["get_squad_context"]()["home"]
    assert facts["players"][0]["role"] == "starter"
    assert facts["availability"][0]["detail"] == "Thigh injury"
    assert facts["availability"][0]["player_id"] == "11"


def test_stats_reject_invalid_counts():
    stats = [
        {"name": "appearances", "value": 7.0},
        {"name": "totalGoals", "value": True},
        {"name": "saves", "value": -1},
    ]
    assert season_stats(
        {"statistics": {"splits": {"categories": [{"stats": stats}]}}}
    ) == {"appearances": 7}


def test_hourly_weather_rolls_over_midnight_and_skips_bad_values():
    fixture = FIXTURE.model_copy(
        update={"kickoff": FIXTURE.kickoff.replace(hour=23, minute=45)}
    )

    def route(request):
        assert request.url.params["end_date"] == "2030-05-02"
        return httpx.Response(
            200,
            json={
                "hourly": {
                    "time": [
                        "2030-05-01T23:00",
                        "2030-05-02T00:00",
                        "2030-05-02T01:00",
                    ],
                    "temperature_2m": [12, None, 10],
                    "relative_humidity_2m": [101, 80, 78],
                    "visibility": [0],
                }
            },
        )

    with httpx.Client(transport=httpx.MockTransport(route)) as client:
        weather = weather_at_kickoff(
            client, fixture, VenueContext(name="Ground"), (3, 4)
        )
    assert weather.humidity_pct is None and weather.visibility_km == 0
    assert [x.humidity_pct for x in weather.following_hours] == [78]


def test_wrong_ground_and_multiple_managers_are_not_used():
    club = {
        "id": 1,
        "name": "Home",
        "grounds": [{"name": "Elsewhere", "capacity": 30000}],
    }
    assert ground_for(club, VenueContext(name="Here")) == (None, None)
    manager = {"role": "Manager", "active": True, "name": {"display": "Example"}}
    body = {"team": club, "compSeason": {"id": 2}, "officials": [manager, manager]}
    with httpx.Client(
        transport=httpx.MockTransport(lambda req: httpx.Response(200, json=body))
    ) as client:
        assert staff(client, {"season": 2, "teams": [club]}, "Home") is None


def test_snapshot_only_returned_for_fixture_and_no_private_odds():
    snapshot = evidence(8)
    entry = Entry(
        fixture=FIXTURE,
        model=MODEL,
        variant="live",
        created=snapshot.collected_at,
        pick="draw",
        probabilities=Probabilities(home=0.3, draw=0.4, away=0.3),
        facts={
            "match_evidence": snapshot.model_dump(mode="json"),
            "excluded_bookmaker_prices": ["secret"],
        },
    )
    with TemporaryDirectory() as directory:
        path = Path(directory) / "db"
        initialize(path)
        save(path, [entry])
        assert "match_evidence" not in results(path)[0]
        detail = results(path, FIXTURE.id)[0]
        assert detail["match_evidence"]["fixture"]["id"] == FIXTURE.id
        assert "secret" not in str(detail)
