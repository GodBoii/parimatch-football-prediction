"""Pre-match player evidence. Selection and fitness are independent observations."""

from datetime import datetime

from .match_sources import (
    name_key,
    object_rows,
    object_value,
    team_key,
    text_value,
    timestamp,
)
from .schemas import Availability, Player, TeamContext

FPL_URL = "https://fantasy.premierleague.com/api/bootstrap-static/"
FPL_NAMES = {
    "manchester city": "man city",
    "manchester united": "man utd",
    "tottenham hotspur": "spurs",
    "nottingham forest": "nott m forest",
    "newcastle united": "newcastle",
    "leeds united": "leeds",
    "brighton hove albion": "brighton",
    "west ham united": "west ham",
    "wolverhampton wanderers": "wolves",
}
FPL_STATUS = {"i": "injured", "s": "suspended", "d": "doubtful", "n": "ineligible"}


def fpl_reports(
    data: dict, club: str, athletes: list[dict], cutoff: datetime
) -> list[Availability]:
    key = team_key(club)
    ids = [
        t["id"]
        for t in object_rows(data.get("teams"))
        if type(t.get("id")) is int
        and team_key(str(t.get("name"))) == FPL_NAMES.get(key, key)
    ]
    if len(ids) != 1:
        return []
    reports = []
    for row in object_rows(data.get("elements")):
        if row.get("team") != ids[0]:
            continue
        status = FPL_STATUS.get(text_value(row.get("status")) or "")
        detail = text_value(row.get("news"))
        published = timestamp(row.get("news_added"))
        if not status or not detail or not published or published > cutoff:
            continue
        name = " ".join(
            filter(
                None,
                (text_value(row.get("first_name")), text_value(row.get("second_name"))),
            )
        )
        dob = text_value(row.get("birth_date"))
        if not name or not dob:
            continue
        matches = [
            a
            for a in athletes
            if str(a.get("dateOfBirth", ""))[:10] == dob
            and set(name_key(name).split())
            & set(name_key(str(a.get("fullName") or a.get("displayName"))).split())
            and str(a.get("id", "")).isdecimal()
        ]
        if len(matches) != 1:
            continue
        player = matches[0]
        reports.append(
            Availability(
                player=text_value(player.get("displayName"), player.get("fullName"))
                or name,
                player_id=str(player["id"]),
                status=status,
                detail=detail[:300],
                source="Fantasy Premier League",
                reported_at=published,
            )
        )
    return reports


def season_stats(row: dict) -> dict[str, int]:
    splits = object_value(object_value(row.get("statistics")).get("splits"))
    keys = (
        "appearances",
        "minutes",
        "minutesPlayed",
        "starts",
        "totalShots",
        "chancesCreated",
        "interceptions",
        "tacklesWon",
        "subIns",
        "totalGoals",
        "goalAssists",
        "shotsOnTarget",
        "yellowCards",
        "redCards",
        "saves",
    )
    return {
        stat["name"]: int(value)
        for group in object_rows(splits.get("categories"))
        for stat in object_rows(group.get("stats"))
        if stat.get("name") in keys
        and type(value := stat.get("value")) in (int, float)
        and 0 <= value <= 10000
        and int(value) == value
    }


def apply_match_sheet(context: TeamContext, roster: dict, confirmed: bool) -> None:
    players = {p.id: p for p in context.players}
    for row in object_rows(roster.get("roster")):
        athlete = object_value(row.get("athlete"))
        key = str(athlete.get("id", ""))
        name = text_value(athlete.get("displayName"), athlete.get("fullName"))
        if not key.isdecimal() or not name:
            continue
        status = (
            text_value(row.get("status"), object_value(row.get("status")).get("name"))
            or ""
        ).lower()
        if status in {"injured", "suspended", "out", "doubtful", "questionable"}:
            context.availability.append(
                Availability(
                    player=name,
                    player_id=key,
                    source="ESPN match sheet",
                    status=status,
                    detail=text_value(
                        object_value(row.get("injury")).get("description"),
                        row.get("reason"),
                    ),
                )
            )
        if not confirmed or type(row.get("starter")) is not bool:
            continue
        if not row["starter"] and (
            row.get("active") is not True or status in {"injured", "suspended", "out"}
        ):
            continue
        player = players.setdefault(
            key, Player(id=key, name=name, shirt=text_value(row.get("jersey")))
        )
        player.role = "starter" if row["starter"] else "substitute"
        position = object_value(row.get("position"))
        player.match_position = text_value(
            position.get("displayName"), position.get("name")
        )
    context.players = list(players.values())
