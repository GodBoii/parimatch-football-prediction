from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

Side = Literal["home", "draw", "away"]
Stage = Literal["fixture", "evidence", "forecast", "analysis"]
FixtureState = Literal["scheduled", "live", "finished", "unavailable"]


class Team(BaseModel):
    id: str
    name: str
    abbreviation: str
    logo: str | None = None


class Fixture(BaseModel):
    id: str = Field(pattern=r"^[0-9]+$")
    home: Team
    away: Team
    competition: str
    competition_key: str
    season: int
    kickoff: datetime
    state: FixtureState
    venue: str | None = None
    neutral: bool = False
    source_url: str


class MatchList(BaseModel):
    fixtures: list[Fixture]


class Result(BaseModel):
    id: str
    kickoff: datetime
    opponent: str
    competition: str
    goals_for: int
    goals_against: int
    opponent_id: str | None = None
    venue_side: Literal["home", "away", "neutral"] | None = None
    finish: Literal["regulation", "extra time", "penalties"] = "regulation"


class News(BaseModel):
    headline: str
    excerpt: str
    published: datetime
    url: str


class TeamHistory(BaseModel):
    matches: list[Result] = Field(default_factory=list)
    seasons_with_results: list[int] = Field(default_factory=list)
    unavailable_seasons: list[int] = Field(default_factory=list)
    first_requested_season: int
    rest_days: float | None = None


class Availability(BaseModel):
    player: str
    status: str
    source: str
    detail: str | None = None
    reported_at: datetime | None = None
    player_id: str | None = None


class Player(BaseModel):
    id: str
    name: str
    position: str | None = None
    shirt: str | None = None
    age: int | None = None
    nationality: str | None = None
    role: Literal["starter", "substitute"] | None = None
    previous_start: bool | None = None
    match_position: str | None = None
    season_stats: dict[str, int] = Field(default_factory=dict)
    profile_url: str | None = None


class TeamContext(BaseModel):
    players: list[Player] = Field(default_factory=list)
    roster_url: str | None = None
    coach: str | None = None
    availability: list[Availability] = Field(default_factory=list)
    coach_profile: dict[str, str] = Field(default_factory=dict)
    coach_source: str | None = None
    formation: str | None = None
    previous_opponent: str | None = None
    previous_formation: str | None = None
    previous_formation_match: str | None = None
    standings: dict[str, float] = Field(default_factory=dict)
    leaders: dict[str, list[str]] = Field(default_factory=dict)


class VenueContext(BaseModel):
    name: str | None = None
    city: str | None = None
    region: str | None = None
    country: str | None = None
    capacity: int | None = None
    surface: str | None = None
    officials: list[str] = Field(default_factory=list)


class Conditions(BaseModel):
    forecast_hour: datetime
    temperature_c: float
    feels_like_c: float | None = None
    humidity_pct: float | None = None
    cloud_cover_pct: float | None = None
    wind_direction_deg: float | None = None
    visibility_km: float | None = None
    precipitation_probability: float | None = Field(default=None, ge=0, le=100)
    precipitation_mm: float | None = Field(default=None, ge=0)
    wind_kmh: float | None = Field(default=None, ge=0)
    wind_gusts_kmh: float | None = Field(default=None, ge=0)


class Weather(Conditions):
    location: str
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    precision: Literal["stadium", "city"]
    elevation_m: float | None = None
    local_kickoff: str | None = None
    following_hours: list[Conditions] = Field(default_factory=list)


class MarketOutcome(BaseModel):
    price: float = Field(ge=0, le=1)
    source: Literal["CLOB midpoint", "Gamma indicative price"]
    liquidity_usd: float | None = Field(default=None, ge=0)
    volume_usd: float | None = Field(default=None, ge=0)
    spread: float | None = Field(default=None, ge=0, le=1)


class Polymarket(BaseModel):
    url: str
    title: str
    captured_at: datetime
    home: MarketOutcome
    draw: MarketOutcome
    away: MarketOutcome


class Evidence(BaseModel):
    fixture: Fixture
    collected_at: datetime
    home_results: list[Result]
    away_results: list[Result]
    home_lineup: list[str]
    away_lineup: list[str]
    news: list[News]
    missing: list[str]
    home_history: TeamHistory | None = None
    away_history: TeamHistory | None = None
    home_context: TeamContext = Field(default_factory=TeamContext)
    away_context: TeamContext = Field(default_factory=TeamContext)
    venue_context: VenueContext | None = None
    weather: Weather | None = None
    polymarket: Polymarket | None = None


class Forecast(BaseModel):
    model: str = "Recent-form Poisson v1"
    home: float
    draw: float
    away: float
    expected_home_goals: float
    expected_away_goals: float
    most_likely: Side
    home_sample: int
    away_sample: int
    training_matches: int = 0
    league_matches: int = 0
    weights: list[float] = Field(default_factory=list)
    draw_weight: float = Field(default=0, ge=0, le=1)
    temperature: float = 1


class AnalystReport(BaseModel):
    summary: str = Field(min_length=8, max_length=800)
    drivers: list[str] = Field(min_length=1, max_length=4)
    uncertainties: list[str] = Field(max_length=16)


class ModelUsage(BaseModel):
    input_tokens: int = Field(ge=0)
    completion_tokens: int = Field(ge=0)
    reasoning_tokens: int | None = Field(default=None, ge=0)


class RankedContext(BaseModel):
    status: Literal["ranked"] = "ranked"
    model: str
    latency_ms: int = Field(ge=0)
    order: list[int] = Field(min_length=2)
    usage: ModelUsage | None = None
    probabilities: dict[int, float] | None = None


class UnavailableRanking(BaseModel):
    status: Literal["unavailable"] = "unavailable"
    model: str
    reason: Literal["missing_key", "insufficient_context", "timeout", "invalid_response", "provider_error"]
    latency_ms: int | None = Field(default=None, ge=0)


class ModelComparison(BaseModel):
    gemini: RankedContext | UnavailableRanking = Field(discriminator="status")
    openrouter: RankedContext | UnavailableRanking = Field(discriminator="status")


ToolName = Literal[
    "get_forecast", "get_recent_results", "get_squad_context",
    "get_team_history", "get_venue_weather", "get_polymarket_context",
]


class ToolActivity(BaseModel):
    id: str
    name: ToolName
    status: Literal["running", "completed", "failed"]


class RunSnapshot(BaseModel):
    id: str
    fixture: Fixture
    created_at: datetime
    stage: Stage
    evidence: Evidence | None = None
    forecast: Forecast | None = None
    analysis: str = ""
    tools: list[ToolActivity] = Field(default_factory=list)
    usage: ModelUsage | None = None


class ActiveRun(RunSnapshot):
    status: Literal["queued", "running"]


class FinishedRun(RunSnapshot):
    status: Literal["completed", "insufficient", "failed"]
    report: AnalystReport | None = None
    report_status: Literal["agno", "local", "fallback", "unavailable"] | None = None
    message: str | None = None
    comparison: ModelComparison | None = None
