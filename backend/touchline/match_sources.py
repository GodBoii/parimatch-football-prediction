import json
import logging
import os
import re
import unicodedata
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

from .schemas import (
    Availability,
    Conditions,
    Fixture,
    MarketOutcome,
    Polymarket,
    Side,
    TeamContext,
    VenueContext,
    Weather,
)

LOGGER = logging.getLogger(__name__)
GAMMA = "https://gamma-api.polymarket.com"
CLOB = "https://clob.polymarket.com"
TEAM_SUFFIXES = {"afc", "cf", "fc", "fk", "sc"}
CLUB_PREFIXES = TEAM_SUFFIXES | {"us"}
CLUB_SUFFIXES = TEAM_SUFFIXES | {"calcio"}
CLUB_ALIASES = {
    "bologna fc 1909": "bologna",
    "deportivo alaves": "alaves",
    "rcd espanyol de barcelona": "espanyol",
}
CITY_ALIASES = {("torino", "italy"): "Turin"}


def name_key(name: str) -> str:
    normalized = unicodedata.normalize("NFKD", name.casefold())
    plain = "".join(letter for letter in normalized if not unicodedata.combining(letter))
    return " ".join(re.findall(r"[^\W_]+", plain))


def team_key(name: str) -> str:
    normalized = name_key(name)
    if alias := CLUB_ALIASES.get(normalized):
        return alias
    parts = normalized.split()
    while len(parts) > 1 and parts[0] in CLUB_PREFIXES:
        parts.pop(0)
    while len(parts) > 1 and parts[-1] in CLUB_SUFFIXES:
        parts.pop()
    return " ".join(parts)


def object_rows(value: object) -> list[dict]:
    return [row for row in value if isinstance(row, dict)] if isinstance(value, list) else []


def object_value(value: object) -> dict:
    return value if isinstance(value, dict) else {}


def text_value(*values: object) -> str | None:
    return next((value.strip() for value in values if isinstance(value, str) and value.strip()), None)


def timestamp(value: object) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(value) if isinstance(value, str) else None
        return parsed if parsed and parsed.tzinfo else None
    except ValueError:
        return None


def public_json(client: httpx.Client, url: str, **params: str | float) -> dict:
    return response_object(client.get(url, params=params, timeout=4))


def response_object(response: httpx.Response) -> dict:
    response.raise_for_status()
    data = response.json()
    if not isinstance(data, dict):
        raise TypeError("Expected a provider object")
    return data


def matches_kickoff(value: object, kickoff: datetime) -> bool:
    start = timestamp(value)
    return start is not None and abs(start - kickoff) <= timedelta(minutes=30)


def json_array(value: object) -> list:
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return []
    return value if isinstance(value, list) else []


def positive_number(value: object, maximum: float = float("inf")) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (float, int, str)):
        return None
    try:
        number = float(value)
        return number if 0 <= number <= maximum and number != float("inf") else None
    except ValueError:
        return None


def polymarket_context(client: httpx.Client, fixture: Fixture) -> Polymarket | None:
    home, away = team_key(fixture.home.name), team_key(fixture.away.name)
    if not home or not away or home == away:
        return None

    def is_fixture(event: dict) -> bool:
        title = event.get("title")
        sides = re.split(r"\s+vs\.?\s+", title, flags=re.IGNORECASE) if isinstance(title, str) else []
        return [team_key(side) for side in sides] == [home, away] and matches_kickoff(event.get("startTime"), fixture.kickoff)

    def find_event(query: str) -> set[str]:
        data = public_json(
            client, f"{GAMMA}/public-search", q=query,
            events_status="active", limit_per_type=15, search_profiles="false", search_tags="false",
        )
        found = set()
        for event in object_rows(data.get("events")):
            slug = event.get("slug")
            if isinstance(slug, str) and re.fullmatch(r"[a-z0-9-]+", slug) and is_fixture(event):
                found.add(slug)
        return found

    candidates = find_event(f"{fixture.home.name} {fixture.away.name}") or find_event(fixture.home.name)
    if len(candidates) != 1:
        return None
    slug = candidates.pop()
    event = public_json(client, f"{GAMMA}/events/slug/{slug}")
    if event.get("slug") != slug or not is_fixture(event) or event.get("active") is not True or event.get("closed") is not False:
        return None
    markets: dict[Side, tuple[dict, int, str]] = {}
    for market in object_rows(event.get("markets")):
        if (
            market.get("sportsMarketType") != "moneyline" or market.get("closed") is not False
            or market.get("acceptingOrders") is not True or not matches_kickoff(market.get("gameStartTime"), fixture.kickoff)
        ):
            continue
        label = team_key(text_value(market.get("groupItemTitle")) or "")
        side: Side
        if label == home:
            side = "home"
        elif label == away:
            side = "away"
        elif label == "draw" or name_key(str(market.get("groupItemTitle", ""))) == name_key(f"Draw {event['title']}"):
            side = "draw"
        else:
            continue
        outcomes = json_array(market.get("outcomes"))
        tokens = json_array(market.get("clobTokenIds"))
        if sorted(str(item).casefold() for item in outcomes) != ["no", "yes"] or len(tokens) != 2:
            continue
        index = next(i for i, label in enumerate(outcomes) if str(label).casefold() == "yes")
        token = tokens[index]
        if side in markets or not isinstance(token, str) or not token.isascii() or not token.isdecimal():
            return None
        markets[side] = (market, index, token)
    tokens = {token for _, _, token in markets.values()}
    if len(markets) != 3 or len(tokens) != 3:
        return None

    try:
        midpoints = response_object(client.post(
            f"{CLOB}/midpoints", json=[{"token_id": token} for token in sorted(tokens)], timeout=4,
        ))
    except (httpx.HTTPError, TypeError, ValueError) as error:
        LOGGER.info("Polymarket midpoint batch unavailable (%s)", type(error).__name__)
        midpoints = {}

    def quote(row: tuple[dict, int, str]) -> MarketOutcome | None:
        market, index, token = row
        price = positive_number(midpoints.get(token), 1)
        if price is not None:
            source = "CLOB midpoint"
        else:
            prices = json_array(market.get("outcomePrices"))
            price = positive_number(prices[index], 1) if len(prices) == 2 else None
            source = "Gamma indicative price"
        if price is None:
            return None
        bid = positive_number(market.get("bestBid"), 1)
        ask = positive_number(market.get("bestAsk"), 1)
        return MarketOutcome(
            price=price, source=source,
            volume_usd=positive_number(market.get("volumeNum")),
            liquidity_usd=positive_number(market.get("liquidityNum")),
            spread=(ask - bid) if ask is not None and bid is not None and ask >= bid else None,
        )

    home_quote, draw_quote, away_quote = (quote(markets[side]) for side in ("home", "draw", "away"))
    if home_quote is None or draw_quote is None or away_quote is None:
        return None
    return Polymarket(
        url=f"https://polymarket.com/event/{slug}", title=str(event["title"]), captured_at=datetime.now(UTC),
        home=home_quote, draw=draw_quote, away=away_quote,
    )


def weather_at_kickoff(
    client: httpx.Client, fixture: Fixture, venue: VenueContext, coordinates: tuple[float, float] | None = None,
) -> Weather | None:
    local_kickoff = None
    precision = "stadium" if coordinates else "city"
    location = venue.name if coordinates else venue.city
    if coordinates is None:
        if not venue.city or not venue.country:
            return None
        country_key = name_key(venue.country)
        country_code = country_key.upper() if re.fullmatch(r"[a-z]{2}", country_key) else None
        area = venue.region or (None if country_code else venue.country)
        city = CITY_ALIASES.get((name_key(venue.city), name_key(venue.country)), venue.city)
        filters = {"countryCode": country_code} if country_code else {}
        data = public_json(
            client, "https://geocoding-api.open-meteo.com/v1/search",
            name=f"{city}, {area}" if area else city, count=30, **filters,
        )
        cities = [
            row for row in object_rows(data.get("results"))
            if country_key in {
                name_key(str(row.get(key, ""))) for key in ("country", "country_code", "admin1")
            }
        ]
        if venue.region:
            cities = [
                row for row in cities
                if name_key(venue.region) in {name_key(str(row.get("admin1", ""))), name_key(str(row.get("admin2", "")))}
            ]
        exact = [row for row in cities if name_key(str(row.get("name", ""))) == name_key(city)]
        if not exact:
            return None
        exact.sort(key=lambda row: positive_number(row.get("population")) or 0, reverse=True)
        place = exact[0]
        if zone := text_value(place.get("timezone")):
            try:
                local_kickoff = fixture.kickoff.astimezone(ZoneInfo(zone)).isoformat(timespec="minutes")
            except (ZoneInfoNotFoundError, ValueError):
                LOGGER.info("Unknown time zone for fixture %s", fixture.id)
        if len(cities) > 1:
            population = positive_number(place.get("population")) or 0
            other = max((positive_number(row.get("population")) or 0) for row in cities if row is not place)
            if (len(exact) > 1 and population <= 10 * (positive_number(exact[1].get("population")) or 0)) or population < other / 10:
                return None
        try:
            coordinates = (float(place["latitude"]), float(place["longitude"]))
        except (KeyError, TypeError, ValueError, OverflowError):
            return None
    if not (-90 <= coordinates[0] <= 90 and -180 <= coordinates[1] <= 180):
        return None
    fields = ("temperature_2m", "precipitation_probability", "precipitation", "wind_speed_10m", "wind_gusts_10m",
              "relative_humidity_2m", "apparent_temperature", "cloud_cover", "visibility", "wind_direction_10m")
    hour = fixture.kickoff.astimezone(UTC).replace(minute=0, second=0, microsecond=0)
    day = hour.date().isoformat()
    data = public_json(
        client, "https://api.open-meteo.com/v1/forecast",
        latitude=coordinates[0], longitude=coordinates[1], hourly=",".join(fields),
        timezone="GMT", start_date=day, end_date=(hour + timedelta(hours=2)).date().isoformat(),
        wind_speed_unit="kmh", temperature_unit="celsius", precipitation_unit="mm",
    )
    hourly = data.get("hourly")
    if not isinstance(hourly, dict) or data.get("utc_offset_seconds", 0) != 0:
        return None
    times = hourly.get("time")
    if not isinstance(times, list):
        return None

    def conditions(at: datetime) -> Conditions | None:
        key = at.strftime("%Y-%m-%dT%H:%M")
        if times.count(key) != 1:
            return None
        index = times.index(key)

        def reading(field: str, upper: float, lower: float = 0) -> float | None:
            values = hourly.get(field)
            if isinstance(values, list) and index < len(values):
                value = values[index]
                if type(value) in (int, float) and lower <= value <= upper:
                    return value
            return None

        temperature = reading("temperature_2m", 70, -100)
        if temperature is None:
            return None
        visibility = reading("visibility", 1000000)
        return Conditions(
            forecast_hour=at, temperature_c=temperature, feels_like_c=reading("apparent_temperature", 100, -120),
            humidity_pct=reading("relative_humidity_2m", 100), cloud_cover_pct=reading("cloud_cover", 100),
            visibility_km=round(visibility / 1000, 1) if visibility is not None else None,
            wind_direction_deg=reading("wind_direction_10m", 360),
            precipitation_probability=reading("precipitation_probability", 100),
            precipitation_mm=reading("precipitation", 1000),
            wind_kmh=reading("wind_speed_10m", 500), wind_gusts_kmh=reading("wind_gusts_10m", 600),
        )

    kickoff = conditions(hour)
    if not kickoff:
        return None
    elevation = data.get("elevation")
    return Weather(
        **kickoff.model_dump(), local_kickoff=local_kickoff,
        elevation_m=elevation if type(elevation) in (float, int) and -500 <= elevation <= 9000 else None,
        location=location or fixture.venue or "Stadium", precision=precision,
        latitude=coordinates[0], longitude=coordinates[1],
        following_hours=[row for i in (1, 2) if (row := conditions(hour + timedelta(hours=i)))],
    )


def sportmonks_coaches(client: httpx.Client, fixture: Fixture) -> dict[str, str]:
    return {side: row.coach for side, row in sportmonks_context(client, fixture).items() if row.coach}


def sportmonks_context(client: httpx.Client, fixture: Fixture) -> dict[str, TeamContext]:
    token = os.environ.get("SPORTMONKS_API_TOKEN")
    if not token:
        return {}
    url = f"https://api.sportmonks.com/v3/football/fixtures/date/{fixture.kickoff.astimezone(UTC).date()}"
    matched = []
    expected = {"home": team_key(fixture.home.name), "away": team_key(fixture.away.name)}
    for page in range(1, 9):
        response = client.get(
            url, headers={"Authorization": token}, timeout=4, follow_redirects=False,
            params={"include": "participants;coaches;sidelined.player;sidelined.sideline;sidelined.type", "per_page": 50, "page": page, "timezone": "UTC",
                    "filters": f"participantSearch:{fixture.home.name}"},
        )
        data = response_object(response)
        for match in object_rows(data.get("data")):
            start = match.get("starting_at_timestamp")
            if type(start) not in (int, float) or not abs(start - fixture.kickoff.timestamp()) <= 1800:
                continue
            participants = object_rows(match.get("participants"))
            if len(participants) != 2:
                continue
            sides = {
                row["meta"].get("location"): row for row in participants
                if isinstance(row.get("meta"), dict) and row.get("id") is not None
            }
            if {side: team_key(str(row.get("name", ""))) for side, row in sides.items()} == expected:
                matched.append((match, sides))
        if not object_value(data.get("pagination")).get("has_more"):
            break
    else:
        LOGGER.info("Sportmonks fixture search exceeded the page limit")
        return {}
    if len(matched) != 1:
        return {}
    match, sides = matched[0]
    result = {}
    for side, participant in sides.items():
        context = TeamContext()
        coaches = [
            coach for coach in object_rows(match.get("coaches"))
            if str(object_value(coach.get("meta")).get("participant_id") or coach.get("team_id")) == str(participant["id"])
        ]
        if len(coaches) == 1:
            coach = coaches[0]
            context.coach = text_value(coach.get("display_name"), coach.get("name"), coach.get("common_name"))
            context.coach_profile = {
                key: value for key in ("name", "date_of_birth", "nationality")
                if (value := text_value(coach.get(key)))
            }
        for row in object_rows(match.get("sidelined")):
            if str(row.get("participant_id") or row.get("team_id")) != str(participant["id"]):
                continue
            player = object_value(row.get("player"))
            name = text_value(player.get("display_name"), player.get("name"))
            if not name:
                continue
            detail = object_value(row.get("sideline"))
            reason = text_value(object_value(row.get("type")).get("name"), detail.get("description"))
            context.availability.append(Availability(
                player=name, status=text_value(row.get("category"), detail.get("category")) or "sidelined",
                detail=reason, source="Sportmonks fixture",
            ))
        result[side] = context
    return result
