"""Season directory from the Premier League's public football feed."""

import re

import httpx

from .match_sources import (
    name_key,
    object_rows,
    object_value,
    public_json,
    team_key,
    text_value,
)
from .schemas import TeamContext, VenueContext

API = "https://footballapi.pulselive.com/football"


def identifier(value: object) -> int | None:
    if type(value) in (int, float) and 0 < value < 10000000 and int(value) == value:
        return int(value)
    return None


def directory(client: httpx.Client, year: int) -> dict:
    seasons = public_json(client, f"{API}/competitions/1/compseasons", pageSize=5)
    season_ids = [
        key
        for row in object_rows(seasons.get("content"))
        if re.search(
            rf"\b{year}/(?:{year + 1}|{(year + 1) % 100:02})$", str(row.get("label"))
        )
        and (key := identifier(row.get("id")))
    ]
    if len(season_ids) != 1:
        return {}
    season = season_ids[0]
    teams = public_json(client, f"{API}/teams", compSeasons=season, pageSize=50)
    return {"season": season, "teams": object_rows(teams.get("content"))}


def club_for(data: dict, name: str) -> dict:
    clubs = [
        row
        for row in data.get("teams", [])
        if team_key(str(row.get("name"))) == team_key(name)
    ]
    return clubs[0] if len(clubs) == 1 else {}


def ground_for(
    club: dict, venue: VenueContext
) -> tuple[int | None, tuple[float, float] | None]:
    grounds = [
        row
        for row in object_rows(club.get("grounds"))
        if venue.name and name_key(str(row.get("name"))) == name_key(venue.name)
    ]
    if len(grounds) != 1:
        return None, None
    ground = grounds[0]
    point = object_value(ground.get("location"))
    lat, lon = point.get("latitude"), point.get("longitude")
    coordinates = None
    if (
        type(lat) in (float, int)
        and type(lon) in (float, int)
        and -90 <= lat <= 90
        and -180 <= lon <= 180
    ):
        coordinates = (lat, lon)
    return identifier(ground.get("capacity")), coordinates


def staff(client: httpx.Client, data: dict, name: str) -> TeamContext | None:
    club = identifier(club_for(data, name).get("id"))
    if not club:
        return None
    season = data["season"]
    result = public_json(client, f"{API}/teams/{club}/compseasons/{season}/staff")
    if (
        object_value(result.get("team")).get("id") != club
        or object_value(result.get("compSeason")).get("id") != season
    ):
        return None
    active = [
        row for row in object_rows(result.get("officials")) if row.get("active") is True
    ]
    managers = [row for row in active if row.get("role") == "Manager"]
    if len(managers) != 1:
        return None
    manager = managers[0]
    coach = text_value(object_value(manager.get("name")).get("display"))
    if not coach:
        return None
    birth = object_value(manager.get("birth"))
    profile = {
        "date_of_birth": text_value(object_value(birth.get("date")).get("label")),
        "birth_country": text_value(object_value(birth.get("country")).get("country")),
        "assistants": ", ".join(
            person
            for row in active
            if row.get("role") == "Assistant Manager"
            and (person := text_value(object_value(row.get("name")).get("display")))
        ),
    }
    return TeamContext(
        coach=coach,
        coach_source="Premier League season staff",
        coach_profile={k: v for k, v in profile.items() if v},
    )
