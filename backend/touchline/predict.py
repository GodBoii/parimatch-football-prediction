"""A reproducible 90-minute baseline based on recent regulation-time scores."""

from datetime import timedelta
from math import exp
from pathlib import Path

from .ratings import Ensemble, Ratings, archive, games
from .schemas import Evidence, Forecast, Result, Side

LEAGUE_PRIOR = 1.32
PRIOR_MATCHES = 4
MIN_RESULTS = 5


def weighted_form(results: list[Result]) -> tuple[float, float]:
    scored = conceded = PRIOR_MATCHES * LEAGUE_PRIOR
    weight_total = float(PRIOR_MATCHES)
    for index, match in enumerate(results):
        weight = 0.92**index
        scored += match.goals_for * weight
        conceded += match.goals_against * weight
        weight_total += weight
    return scored / weight_total, conceded / weight_total


def goal_probabilities(rate: float) -> list[float]:
    probabilities = [exp(-rate)]
    for goals in range(1, 20):
        probabilities.append(probabilities[-1] * rate / goals)
    return probabilities


def baseline(evidence: Evidence) -> Forecast | None:
    home_count, away_count = len(evidence.home_results), len(evidence.away_results)
    if min(home_count, away_count) < MIN_RESULTS:
        return None

    home_attack, home_conceded = weighted_form(evidence.home_results)
    away_attack, away_conceded = weighted_form(evidence.away_results)
    home_advantage = 1 if evidence.fixture.neutral else 1.13
    home_rate = max(
        0.15, min(4.5, home_attack * away_conceded / LEAGUE_PRIOR * home_advantage)
    )
    away_rate = max(
        0.15, min(4.5, away_attack * home_conceded / LEAGUE_PRIOR / home_advantage)
    )
    probabilities: dict[Side, float] = {"home": 0.0, "draw": 0.0, "away": 0.0}
    for home_goals, home_prob in enumerate(goal_probabilities(home_rate)):
        for away_goals, away_prob in enumerate(goal_probabilities(away_rate)):
            outcome: Side = (
                "home"
                if home_goals > away_goals
                else "away"
                if home_goals < away_goals
                else "draw"
            )
            probabilities[outcome] += home_prob * away_prob

    total = sum(probabilities.values())
    return Forecast(
        home=probabilities["home"] / total,
        draw=probabilities["draw"] / total,
        away=probabilities["away"] / total,
        expected_home_goals=round(home_rate, 2),
        expected_away_goals=round(away_rate, 2),
        most_likely=max(probabilities, key=lambda side: probabilities[side]),
        home_sample=home_count,
        away_sample=away_count,
    )


def predict(evidence: Evidence, path: Path | None = None) -> Forecast | None:
    return compare_versions(evidence, path)[1]


def compare_versions(
    evidence: Evidence, path: Path | None = None
) -> tuple[Forecast | None, Forecast | None]:
    f = evidence.fixture
    if evidence.collected_at >= f.kickoff or f.state != "scheduled":
        return None, None

    def completed(matches):
        unique = {
            m.id: m
            for m in matches
            if m.id != f.id
            and m.finish == "regulation"
            and m.kickoff + timedelta(hours=2) <= evidence.collected_at
            and min(m.goals_for, m.goals_against) >= 0
        }
        return sorted(unique.values(), key=lambda m: m.kickoff, reverse=True)

    home, away = completed(evidence.home_results), completed(evidence.away_results)
    if min(len(home), len(away)) < MIN_RESULTS:
        return None, None
    ordered = (
        archive(path, evidence)
        if path
        else sorted(
            {
                g.id: g
                for g in games(evidence)
                if g.time >= evidence.collected_at.timestamp() - 6 * 365 * 86400
            }.values()
        )
    )
    ratings = Ratings()
    rows = list(ratings.walk(ordered))
    if min(len(ratings.teams[k].form) for k in (f.home.id, f.away.id)) < MIN_RESULTS:
        fallback = baseline(
            evidence.model_copy(update={"home_results": home, "away_results": away})
        )
        return fallback, fallback
    features = ratings.features(
        int(f.kickoff.timestamp()), f.competition, f.home.id, f.away.id, f.neutral
    )
    model = Ensemble(rows)
    if f.neutral:
        # Learned intercepts can favor the first-listed team even with a zero venue feature.
        reverse = ratings.features(
            int(f.kickoff.timestamp()), f.competition, f.away.id, f.home.id, True
        )
        inputs = [features, reverse]
    else:
        inputs = [features]

    def forecast(name, probs):
        if f.neutral:
            forward, backward = probs
            p = (forward + backward[::-1]) / 2
        else:
            p = probs[0]
        return Forecast(
            model=name,
            home=p[0],
            draw=p[1],
            away=p[2],
            expected_home_goals=round(features[0], 2),
            expected_away_goals=round(features[1], 2),
            most_likely=("home", "draw", "away")[p.argmax()],
            home_sample=len(ratings.teams[f.home.id].form),
            away_sample=len(ratings.teams[f.away.id].form),
            training_matches=model.n,
            league_matches=ratings.leagues[f.competition][0],
            weights=model.weights.tolist(),
            temperature=model.temperature,
            draw_weight=model.draw_model.weight
            if name == "Touchline v3" and model.draw_model
            else 0,
        )

    return forecast("Touchline v2", model.v2(inputs)), forecast(
        "Touchline v3", model.probabilities(inputs)
    )
