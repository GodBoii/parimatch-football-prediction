import logging
import re
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor, wait
from datetime import UTC, date, datetime, time, timedelta
from functools import lru_cache
from math import isfinite
from time import monotonic
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

import httpx

from . import premier_league
from .match_sources import (
    object_rows,
    object_value,
    polymarket_context,
    public_json,
    sportmonks_context,
    text_value,
    weather_at_kickoff,
)
from .schemas import (
    Evidence,
    Fixture,
    FixtureState,
    News,
    Player,
    Result,
    Team,
    TeamContext,
    TeamHistory,
    VenueContext,
)
from .squad import FPL_URL, apply_match_sheet, fpl_reports, season_stats

ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer"
FEED_ZONE = ZoneInfo("America/New_York")
LOGGER = logging.getLogger(__name__)
FULL_TIME = {"STATUS_FULL_TIME", "STATUS_FINAL"}
OTHER_FINISHES = {"STATUS_FINAL_AET": "extra time", "STATUS_FINAL_PEN": "penalties"}
PRE_MATCH = {"STATUS_SCHEDULED", "STATUS_PRE_GAME"}
HISTORY_SIZE = 12
EVIDENCE_TIMEOUT = 7.0
ARCHIVE_TIMEOUT = 4.0


class ProviderError(Exception):
    pass


def parse_time(value: str) -> datetime:
    timestamp = datetime.fromisoformat(value)
    if timestamp.tzinfo is None:
        raise ValueError("ESPN returned a date without a timezone")
    return timestamp


def espn_url(value: object, domain: str) -> str | None:
    if not isinstance(value, str):
        return None
    try:
        url = urlparse(value)
    except ValueError:
        return None
    if url.scheme == "https" and url.hostname and (url.hostname == domain or url.hostname.endswith("." + domain)):
        return value
    return None


def team(competitor: dict) -> Team:
    row = competitor["team"]
    crest = espn_url(row.get("logo"), "espncdn.com")
    if crest is None:
        crest = next(
            (url for entry in row.get("logos", []) if (url := espn_url(entry.get("href"), "espncdn.com"))),
            None,
        )
    return Team(
        id=str(row["id"]),
        name=row["displayName"],
        abbreviation=row.get("abbreviation") or row["displayName"][:3],
        logo=crest,
    )


def parse_fixture(event: dict, league: dict | None = None, season: dict | None = None) -> Fixture:
    competition = event["competitions"][0]
    competitors = object_rows(competition.get("competitors"))
    sides = {row["homeAway"]: team(row) for row in competitors}
    if len(competitors) != 2 or sides.keys() != {"home", "away"} or sides["home"].id == sides["away"].id:
        raise ValueError("ESPN fixture participants did not identify two different teams")
    status = competition.get("status", event.get("status", {})).get("type", {})
    state: FixtureState = "unavailable"
    if status.get("name") in PRE_MATCH and competition.get("timeValid") is not False:
        state = "scheduled"
    elif status.get("state") == "in":
        state = "live"
    elif status.get("completed") or status.get("name") in FULL_TIME:
        state = "finished"

    league = league or event.get("league") or {}
    season = season or event.get("season") or {}
    season_slug = season.get("slug") or "football"
    group_key = re.sub(r"^\d{4}(?:-\d{2,4})?-", "", season_slug)
    label = league.get("shortName") or league.get("name") or group_key.replace("-", " ").title()
    kickoff = parse_time(event.get("date") or competition["date"])
    return Fixture(
        id=str(event["id"]),
        home=sides["home"],
        away=sides["away"],
        competition=label,
        competition_key=league.get("slug") or (event.get("uid") or "").partition("~l:")[2].partition("~")[0] or group_key,
        season=season.get("year") or kickoff.year,
        kickoff=kickoff,
        state=state,
        venue=(competition.get("venue") or event.get("venue") or {}).get("fullName"),
        neutral=(
            bool(competition.get("neutralSite"))
            or league.get("slug") == "fifa.world"
            or group_key.startswith("fifa-world-cup") and "qualif" not in group_key
        ),
        source_url=f"https://www.espn.com/soccer/match/_/gameId/{event['id']}",
    )


def regulation_score(row: dict) -> int:
    score = row["score"]
    value = score["value"] if isinstance(score, dict) else score
    if isinstance(value, bool):
        raise TypeError("Invalid regulation score")
    amount = float(value)
    if not amount.is_integer() or not 0 <= amount <= 30:
        raise ValueError("Invalid regulation score")
    return int(amount)


def match_records(events: list[dict], fixture: Fixture, team_id: str, as_of: datetime) -> list[tuple[str, Result]]:
    matches: dict[str, tuple[str, Result]] = {}
    for event in events:
        try:
            match_id = str(event["id"])
            kickoff = parse_time(event["date"])
            if match_id == fixture.id or kickoff >= min(fixture.kickoff, as_of):
                continue
            competition = event["competitions"][0]
            status = competition["status"]["type"]["name"]
            if status not in FULL_TIME and status not in OTHER_FINISHES:
                continue
            participants = competition["competitors"]
            if len(participants) != 2 or str(participants[0]["id"]) == str(participants[1]["id"]):
                continue
            own, opponent = sorted(participants, key=lambda row: str(row["id"]) != team_id)
            if str(own["id"]) != team_id:
                continue
            league = event.get("league") or {}
            venue_side = own.get("homeAway")
            matches[match_id] = (league.get("slug", ""), Result(
                id=match_id,
                kickoff=kickoff,
                opponent=opponent["team"]["displayName"],
                competition=league.get("shortName") or league.get("name") or "Football",
                goals_for=regulation_score(own),
                goals_against=regulation_score(opponent),
                opponent_id=str(opponent["id"]),
                venue_side=(
                    "neutral" if competition.get("neutralSite") is True
                    else venue_side if venue_side in ("home", "away") else None
                ),
                finish=OTHER_FINISHES.get(status, "regulation"),
            ))
        except (AttributeError, IndexError, KeyError, TypeError, ValueError):
            continue
    return sorted(matches.values(), key=lambda entry: entry[1].kickoff, reverse=True)


def forecast_results(records: list[tuple[str, Result]], fixture: Fixture, as_of: datetime) -> list[Result]:
    ordered = [
        (slug, result) for slug, result in records
        if result.finish == "regulation" and result.kickoff >= as_of - timedelta(days=730)
    ]
    same_league = [result for slug, result in ordered if slug == fixture.competition_key]
    return (same_league if len(same_league) >= 8 else [result for _, result in ordered])[:HISTORY_SIZE]


def recent_results(events: list[dict], fixture: Fixture, team_id: str, as_of: datetime) -> list[Result]:
    return forecast_results(match_records(events, fixture, team_id, as_of), fixture, as_of)


def squad_context(summary: dict, fixture: Fixture, as_of: datetime) -> tuple[list[str], list[str], list[News]]:
    news: list[News] = []
    seen_urls: set[str] = set()
    for article in object_rows(object_value(summary.get("news")).get("articles")):
        headline = text_value(article.get("headline"))
        if not headline:
            continue
        excerpt = text_value(article.get("description")) or ""
        text = f"{headline} {excerpt}".casefold()
        if not any(re.search(r"(?<!\w)" + re.escape(side.name.casefold()) + r"(?!\w)", text) for side in (fixture.home, fixture.away)):
            continue
        try:
            updated = article.get("lastModified") or article["published"]
            published = parse_time(article["published"])
            if not as_of - timedelta(days=7) <= published <= as_of or parse_time(updated) > as_of:
                continue
            links = object_value(article.get("links"))
            url = espn_url(object_value(links.get("web")).get("href"), "espn.com")
            if url and url not in seen_urls:
                seen_urls.add(url)
                news.append(News(headline=headline[:250], excerpt=excerpt[:350], published=published, url=url))
        except (AttributeError, KeyError, TypeError, ValueError):
            continue
    return (
        starting_lineup(roster_for(summary, fixture.home.id), "home"),
        starting_lineup(roster_for(summary, fixture.away.id), "away"),
        sorted(news, key=lambda item: item.published, reverse=True)[:4],
    )


def roster_for(summary: dict, team_id: str) -> dict:
    rosters = [
        row for row in object_rows(summary.get("rosters"))
        if isinstance(row.get("team"), dict) and str(row["team"].get("id")) == team_id
    ]
    return rosters[0] if len(rosters) == 1 else {}


def starting_lineup(roster: dict, side: str) -> list[str]:
    if roster.get("homeAway") != side:
        return []
    starters: dict[str, str] = {}
    for player in object_rows(roster.get("roster")):
        if player.get("starter") is not True:
            continue
        athlete = player.get("athlete")
        if not isinstance(athlete, dict):
            return []
        player_id = str(athlete.get("id", ""))
        name = text_value(athlete.get("displayName"), athlete.get("fullName"))
        if not player_id.isdecimal() or player_id in starters or not name:
            return []
        starters[player_id] = name
    return list(starters.values()) if len(starters) == 11 else []


def formation(roster: dict) -> str | None:
    value = text_value(roster.get("formation"))
    if value and re.fullmatch(r"[1-9](?:-[1-9]){2,4}", value) and sum(map(int, value.split("-"))) == 10:
        return value
    return None


def team_snapshot(summary: dict, side: Team, has_lineup: bool) -> TeamContext:
    standings: dict[str, float] = {}
    for group in object_rows(object_value(summary.get("standings")).get("groups")):
        for entry in object_rows(object_value(group.get("standings")).get("entries")):
            entry_team = entry.get("team")
            entry_id = entry_team.get("id") if isinstance(entry_team, dict) else entry.get("id")
            if str(entry_id) != side.id:
                continue
            for stat in object_rows(entry.get("stats")):
                key, value = stat.get("name"), stat.get("value")
                if key in {"rank", "points", "gamesPlayed", "wins", "ties", "losses", "pointDifferential"} and type(value) in (int, float) and isfinite(value):
                    standings[key] = value

    leaders: dict[str, list[str]] = {}
    for row in object_rows(summary.get("leaders")):
        if str(object_value(row.get("team")).get("id")) != side.id:
            continue
        for category in object_rows(row.get("leaders")):
            label = text_value(category.get("displayName"))
            players = []
            for leader in object_rows(category.get("leaders"))[:3]:
                name = text_value(object_value(leader.get("athlete")).get("displayName"))
                stats = text_value(leader.get("displayValue"))
                if name and stats:
                    players.append(f"{name} ({stats})")
            if label and players:
                leaders[label] = players

    roster = roster_for(summary, side.id)
    competitions = object_rows(object_value(summary.get("header")).get("competitions"))
    participants = object_rows(competitions[0].get("competitors")) if competitions else []
    coach = None
    for row in [roster, *participants]:
        if str(object_value(row.get("team")).get("id")) == side.id and isinstance(row.get("coach"), dict):
            coach = text_value(row["coach"].get("displayName"), row["coach"].get("fullName"))
            if coach:
                break
    return TeamContext(
        formation=formation(roster) if has_lineup else None, coach=coach, coach_source="ESPN match report" if coach else None,
        standings=standings, leaders=leaders,
    )


def squad_players(data: dict) -> list[Player]:
    players: dict[str, Player] = {}
    for row in object_rows(data.get("athletes")):
        name = text_value(row.get("displayName"), row.get("fullName"))
        player_id = str(row.get("id", ""))
        if not player_id.isdecimal() or not name:
            continue
        profile_url = next(
            (url for link in object_rows(row.get("links"))
             if "playercard" in (link.get("rel") or []) and (url := espn_url(link.get("href"), "espn.com"))),
            None,
        )
        position = object_value(row.get("position"))
        players[player_id] = Player(
            id=player_id, name=name, position=text_value(position.get("displayName"), position.get("name")),
            shirt=text_value(row.get("jersey")), age=row.get("age") if type(row.get("age")) is int else None,
            profile_url=profile_url, nationality=text_value(row.get("citizenship")), season_stats=season_stats(row),
        )
    return list(players.values())


def venue_snapshot(fixture: Fixture, summary: dict) -> tuple[VenueContext, tuple[float, float] | None]:
    game_info = object_value(summary.get("gameInfo"))
    venue = object_value(game_info.get("venue"))
    address = object_value(venue.get("address"))
    point = object_value(venue.get("coordinates")) or venue
    latitude, longitude = point.get("latitude"), point.get("longitude")
    coordinates = None
    if type(latitude) in (float, int) and type(longitude) in (float, int) and -90 <= latitude <= 90 and -180 <= longitude <= 180:
        coordinates = (latitude, longitude)
    return VenueContext(
        name=text_value(venue.get("fullName"), fixture.venue), city=text_value(address.get("city")),
        region=text_value(address.get("state")), country=text_value(address.get("country")),
        capacity=venue.get("capacity") if type(venue.get("capacity")) is int else None,
        surface=text_value(venue.get("surface")),
        officials=[
            name for row in object_rows(game_info.get("officials"))
            if (name := text_value(row.get("displayName"), row.get("fullName")))
        ],
    ), coordinates


def optional_data[T](label: str, fetch: Callable[[], T]) -> T | None:
    try:
        return fetch()
    except (ProviderError, httpx.HTTPError, AttributeError, IndexError, KeyError, TypeError, ValueError) as error:
        LOGGER.info("%s unavailable (%s)", label, type(error).__name__)
        return None


def completed_data[T](future: Future[T] | None, completed: set[Future]) -> T | None:
    return future.result() if future is not None and future in completed else None


class EspnFeed:
    def __init__(self, client: httpx.Client | None = None) -> None:
        self.client = client if client is not None else httpx.Client(
            timeout=httpx.Timeout(8, connect=3, pool=2),
            limits=httpx.Limits(max_connections=40, max_keepalive_connections=24, keepalive_expiry=30),
            follow_redirects=True,
        )
        self.recent_pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="touchline-recent")
        self.context_pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="touchline-context")
        self.archive_pool = ThreadPoolExecutor(max_workers=12, thread_name_prefix="touchline-archive")
        self.leagues: dict[str, tuple[str, str]] = {}
        self.scoreboard = lru_cache(maxsize=16)(self._fetch_scoreboard)
        self.directory = lru_cache(maxsize=2)(lambda year, window: premier_league.directory(self.client, year))
        self.fpl = lru_cache(maxsize=1)(lambda window: public_json(self.client, FPL_URL))
        self.schedule = lru_cache(maxsize=512)(self._fetch_schedule)

    def close(self) -> None:
        for pool in (self.recent_pool, self.context_pool, self.archive_pool):
            pool.shutdown(cancel_futures=True)
        self.client.close()
        self.scoreboard.cache_clear()
        self.schedule.cache_clear()
        self.fpl.cache_clear()
        self.directory.cache_clear()

    def get(self, path: str, *, timeout: float = 8, **params: str | int) -> dict:
        try:
            response = self.client.get(
                f"{ESPN}/{path}", params=params, timeout=httpx.Timeout(timeout, connect=3, pool=2),
            )
            response.raise_for_status()
            payload = response.json()
        except (httpx.HTTPError, ValueError) as error:
            raise ProviderError("ESPN football data is temporarily unavailable.") from error
        if not isinstance(payload, dict):
            raise ProviderError("ESPN returned an unexpected football response.")
        return payload

    def _fetch_scoreboard(self, feed_date: date, _cache_window: int) -> tuple[Fixture, ...]:
        payload = self.get("all/scoreboard", dates=feed_date.strftime("%Y%m%d"), limit=1000)
        events = payload.get("events")
        if not isinstance(events, list):
            raise ProviderError("ESPN returned an unexpected fixture list.")
        fixtures: list[Fixture] = []
        for event in events:
            try:
                fixtures.append(parse_fixture(event))
            except (AttributeError, IndexError, KeyError, TypeError, ValueError):
                LOGGER.debug("Skipped an incomplete ESPN fixture")
        return tuple(fixtures)

    def fixtures(self, day: date, zone: ZoneInfo) -> list[Fixture]:
        start = datetime.combine(day, time.min, zone)
        end = datetime.combine(day + timedelta(days=1), time.min, zone)
        first = start.astimezone(FEED_ZONE).date()
        last = (end - timedelta(microseconds=1)).astimezone(FEED_ZONE).date()
        feed_dates = [first + timedelta(days=offset) for offset in range((last - first).days + 1)]
        cache_window = int(datetime.now(UTC).timestamp()) // 90
        with ThreadPoolExecutor(max_workers=2) as pool:
            rows = pool.map(lambda feed_date: self.scoreboard(feed_date, cache_window), feed_dates)
            matches = {match.id: match for events in rows for match in events if start <= match.kickoff < end}

        representatives = {match.competition_key: match.id for match in matches.values()}
        unknown = [(key, match_id) for key, match_id in representatives.items() if key.isdecimal() and key not in self.leagues]
        if unknown:
            with ThreadPoolExecutor(max_workers=10) as pool:
                for league in pool.map(self.competition_for, unknown):
                    if league:
                        key, slug, name = league
                        self.leagues[key] = (slug, name)

        hydrated = []
        for match in matches.values():
            league = self.leagues.get(match.competition_key)
            if league:
                slug, label = league
                match = match.model_copy(update={"competition": label, "competition_key": slug})
            elif match.competition_key.isdecimal():
                match = match.model_copy(update={"competition": f"{match.competition} · ESPN {match.competition_key}"})
            hydrated.append(match)
        now = datetime.now(UTC)
        return sorted(hydrated, key=lambda match: (match.state != "scheduled" or match.kickoff <= now, match.kickoff))

    def competition_for(self, representative: tuple[str, str]) -> tuple[str, str, str] | None:
        key, match_id = representative
        try:
            summary = self.get("all/summary", event=match_id, timeout=5)
            league = summary["header"]["league"]
            if str(league["id"]) == key:
                return key, league["slug"], league.get("shortName") or league["name"]
        except (ProviderError, KeyError, TypeError):
            LOGGER.debug("ESPN competition metadata unavailable for %s", key)
        return None

    def get_fixture(self, fixture_id: str) -> tuple[Fixture, dict]:
        summary = self.get("all/summary", event=fixture_id)
        header = summary.get("header") or {}
        try:
            if str(header["id"]) != fixture_id:
                raise ValueError("Fixture ID did not match")
            fixture = parse_fixture(header, header.get("league"), header.get("season"))
            if not fixture.venue:
                venue = object_value(object_value(summary.get("gameInfo")).get("venue"))
                fixture = fixture.model_copy(update={"venue": venue.get("fullName")})
        except (AttributeError, IndexError, KeyError, TypeError, ValueError) as error:
            raise ProviderError("ESPN could not verify the selected fixture.") from error
        return fixture, summary

    def _fetch_schedule(self, team_id: str, year: int, _cache_window: int) -> list[dict]:
        response = self.get(f"all/teams/{team_id}/schedule", season=year, limit=500, timeout=6)
        events = response.get("events")
        if not isinstance(events, list):
            raise ProviderError("ESPN returned an unexpected team schedule.")
        returned_year = object_value(response.get("requestedSeason")).get("year")
        if returned_year != year and (events or returned_year is not None):
            raise ProviderError("ESPN responded with a different team season.")
        return object_rows(events)

    def team_roster(self, fixture: Fixture, side: Team) -> tuple[list[Player], str | None, list[dict]]:
        if not re.fullmatch(r"[a-zA-Z0-9._-]+", fixture.competition_key):
            return [], None, []
        data = self.get(f"{fixture.competition_key}/teams/{side.id}/roster", season=fixture.season, timeout=6)
        if str(object_value(data.get("team")).get("id")) != side.id or object_value(data.get("season")).get("year") != fixture.season:
            return [], None, []
        players = squad_players(data)
        url = f"https://www.espn.com/soccer/team/squad/_/id/{side.id}" if players else None
        return players, url, object_rows(data.get("athletes"))

    def previous_formation(self, team_id: str, matches: list[Result]) -> tuple[str, str, str, set[str]] | None:
        for match in matches[:2]:
            summary = optional_data(
                "ESPN match summary", lambda match_id=match.id: self.get("all/summary", event=match_id, timeout=4),
            )
            if not summary or str((summary.get("header") or {}).get("id")) != match.id:
                continue
            roster = roster_for(summary, team_id)
            found = formation(roster)
            ids = set()
            if starting_lineup(roster, match.venue_side or ""):
                ids = {str(row["athlete"]["id"]) for row in roster["roster"] if isinstance(row, dict) and row.get("starter") is True}
            if found:
                return found, f"https://www.espn.com/soccer/match/_/gameId/{match.id}", match.opponent, ids
        return None

    def history_from_schedules(
        self, schedules: dict[int, list[dict] | None], fixture: Fixture, side: Team, as_of: datetime,
    ) -> tuple[TeamHistory, list[Result]]:
        by_id: dict[str, tuple[str, Result]] = {}
        recent_by_id: dict[str, tuple[str, Result]] = {}
        recent_years = (fixture.season, fixture.season - 1)
        covered = []
        failed = []
        for year, events in schedules.items():
            if events is None:
                failed.append(year)
                continue
            records = match_records(events, fixture, side.id, as_of)
            if records:
                covered.append(year)
            for slug, record in records:
                by_id.setdefault(record.id, (slug, record))
                if year in recent_years:
                    recent_by_id.setdefault(record.id, (slug, record))
        records = sorted(by_id.values(), key=lambda item: item[1].kickoff, reverse=True)
        matches = [match for _, match in records]
        recent = sorted(recent_by_id.values(), key=lambda item: item[1].kickoff, reverse=True)
        rest_days = None
        if recent and not any(year in failed for year in recent_years):
            rest_days = round((fixture.kickoff - recent[0][1].kickoff).total_seconds() / 86400, 1)
        return TeamHistory(
            matches=matches, first_requested_season=min(schedules), seasons_with_results=covered, unavailable_seasons=failed,
            rest_days=rest_days,
        ), forecast_results(recent, fixture, as_of)

    def evidence(self, fixture: Fixture, summary: dict, as_of: datetime) -> Evidence:
        started = monotonic()
        deadline = started + min(EVIDENCE_TIMEOUT, max(0, (fixture.kickoff - as_of).total_seconds()))
        sides = (fixture.home, fixture.away)
        years = range(fixture.season, min(fixture.season - 1, 2001) - 1, -1)
        recent_years = (fixture.season, fixture.season - 1)
        venue, coordinates = venue_snapshot(fixture, summary)
        home_lineup, away_lineup, news = squad_context(summary, fixture, as_of)
        contexts = {
            side.id: team_snapshot(summary, side, bool(lineup))
            for side, lineup in zip(sides, (home_lineup, away_lineup), strict=True)
        }

        def load_season(side: Team, year: int) -> list[dict] | None:
            cutoff = deadline if year in recent_years else min(deadline, started + ARCHIVE_TIMEOUT)
            if monotonic() >= cutoff:
                return None
            interval = 180 if year in recent_years else 86400
            return optional_data(f"ESPN schedule {side.id}/{year}", lambda: self.schedule(side.id, year, int(as_of.timestamp()) // interval))

        recent = {
            (side.id, year): self.recent_pool.submit(load_season, side, year)
            for year in recent_years for side in sides
        }
        market_future = self.context_pool.submit(optional_data, "Polymarket", lambda: polymarket_context(self.client, fixture))
        directory = None
        if fixture.competition_key == "eng.1":
            directory = self.context_pool.submit(
                optional_data, "Premier League directory", lambda: self.directory(fixture.season, int(as_of.timestamp()) // 3600),
            )
        staff = self.context_pool.submit(optional_data, "Sportmonks", lambda: sportmonks_context(self.client, fixture))
        reports = None
        if fixture.competition_key == "eng.1":
            reports = self.context_pool.submit(optional_data, "FPL", lambda: self.fpl(int(as_of.timestamp()) // 300))
        rosters = {
            side.id: self.context_pool.submit(optional_data, "ESPN roster", lambda side=side: self.team_roster(fixture, side))
            for side in sides
        }
        archive = {
            (side.id, year): self.archive_pool.submit(load_season, side, year)
            for year in years if year not in recent_years for side in sides
        }

        staff_by_team = {}
        if directory:
            done, _ = wait([directory], timeout=max(0, min(deadline, started + 2) - monotonic()))
            clubs = completed_data(directory, done) or {}
            if clubs:
                if not fixture.neutral:
                    club = premier_league.club_for(clubs, fixture.home.name)
                    capacity, point = premier_league.ground_for(club, venue)
                    venue.capacity = venue.capacity or capacity
                    coordinates = coordinates or point
                staff_by_team = {
                    side.id: self.context_pool.submit(
                        optional_data, "Premier League staff",
                        lambda side=side: premier_league.staff(self.client, clubs, side.name),
                    ) for side in sides
                }
        weather_future = self.context_pool.submit(
            optional_data, "Open-Meteo", lambda: weather_at_kickoff(self.client, fixture, venue, coordinates),
        )
        # Formations only need the latest matches. Let each team's two current
        # schedules unlock its lookup without waiting for older seasons.
        formations = {}
        for side in sides:
            schedule_futures = [recent[side.id, year] for year in recent_years]
            done, _ = wait(schedule_futures, timeout=max(0, min(deadline, started + 2.5) - monotonic()))
            events = [event for future in schedule_futures for event in (completed_data(future, done) or [])]
            matches = [match for _, match in match_records(events, fixture, side.id, as_of)]
            if matches and monotonic() < deadline:
                formations[side.id] = self.context_pool.submit(
                    optional_data, "ESPN previous formation", lambda side=side, matches=matches: self.previous_formation(side.id, matches),
                )

        archived, archive_pending = wait(archive.values(), timeout=max(0, min(deadline, started + ARCHIVE_TIMEOUT) - monotonic()))
        for future in archive_pending:
            future.cancel()
        source_futures = [*recent.values(), market_future, weather_future, staff, *staff_by_team.values(), *rosters.values(), *formations.values()]
        if reports is not None:
            source_futures.append(reports)
        completed, pending = wait(source_futures, timeout=max(0, deadline - monotonic()))
        for future in pending:
            future.cancel()
        LOGGER.info(
            "Fixture %s evidence collected in %.2fs; %d archive and %d current lookups exceeded the collection window",
            fixture.id, monotonic() - started, len(archive_pending), len(pending),
        )
        histories = {
            side.id: self.history_from_schedules(
                {
                    year: completed_data(recent[side.id, year], completed) if year in recent_years
                    else completed_data(archive[side.id, year], archived)
                    for year in years
                },
                fixture, side, as_of,
            )
            for side in sides
        }
        staff_data = completed_data(staff, completed) or {}
        fpl = completed_data(reports, completed) or {}
        for label, side, lineup in zip(("home", "away"), sides, (home_lineup, away_lineup), strict=True):
            context = contexts[side.id]
            if roster := completed_data(rosters[side.id], completed):
                context.players, context.roster_url, athletes = roster
                context.availability.extend(fpl_reports(fpl, side.name, athletes, min(as_of, fixture.kickoff)))
            if extra := staff_data.get(label):
                context.availability.extend(extra.availability)
                if not context.coach and extra.coach:
                    context.coach, context.coach_source = extra.coach, "Sportmonks match data"
                if context.coach == extra.coach and extra.coach:
                    context.coach_profile = extra.coach_profile
            if not context.coach and (season_staff := completed_data(staff_by_team.get(side.id), completed)):
                context.coach, context.coach_source = season_staff.coach, season_staff.coach_source
                context.coach_profile = season_staff.coach_profile
            sheet = roster_for(summary, side.id)
            if sheet.get("homeAway") == label:
                apply_match_sheet(context, sheet, bool(lineup))
            if previous := completed_data(formations.get(side.id), completed):
                context.previous_formation, context.previous_formation_match, context.previous_opponent, ids = previous
                if ids:
                    for player in context.players:
                        player.previous_start = player.id in ids
        market = completed_data(market_future, completed)
        weather = completed_data(weather_future, completed)

        home_history, home_results = histories[fixture.home.id]
        away_history, away_results = histories[fixture.away.id]
        home_context, away_context = contexts[fixture.home.id], contexts[fixture.away.id]
        missing = ["Historical xG and opponent ratings are unavailable to this model."]
        if not home_lineup or not away_lineup:
            missing.append("Confirmed starting lineups are missing for at least one team.")
        if not news:
            missing.append("The feed returned no recent team-specific articles.")
        if not home_context.availability or not away_context.availability:
            missing.append("No individual availability reports for at least one team. Fitness remains unknown.")
        if any(not c.coach or c.coach_source == "Premier League season staff" for c in contexts.values()):
            missing.append("Verified match coaches are missing for at least one team.")
        if not home_context.formation or not away_context.formation:
            missing.append("Confirmed formations are missing for at least one team.")
        if not home_context.players or not away_context.players:
            missing.append("Season squad data is missing for at least one team.")
        if home_history.unavailable_seasons or away_history.unavailable_seasons:
            missing.append("ESPN did not return every requested season.")
        if any(year in history.unavailable_seasons for history in (home_history, away_history) for year in recent_years):
            missing.append("At least one recent season was unavailable. The forecast uses the regulation results that were verified.")
        for side, results in zip(sides, (home_results, away_results), strict=True):
            if results and results[0].kickoff < as_of - timedelta(days=60):
                missing.append(f"{side.name}'s latest forecast result is over 60 days old.")
        if weather is None:
            missing.append("Kickoff weather is unavailable.")
        if market is None:
            missing.append("A complete active Polymarket 90-minute market could not be verified.")
        return Evidence(
            fixture=fixture, collected_at=as_of, home_results=home_results, away_results=away_results,
            home_lineup=home_lineup, away_lineup=away_lineup, news=news, missing=missing,
            home_history=home_history, away_history=away_history, home_context=home_context, away_context=away_context,
            venue_context=venue, weather=weather, polymarket=market,
        )
