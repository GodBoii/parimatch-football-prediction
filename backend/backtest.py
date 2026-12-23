"""Offline comparison. No provider requests, model API calls or production writes."""

import json
import re
from collections import defaultdict, deque
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from touchline.predict import LEAGUE_PRIOR, PRIOR_MATCHES, compare_versions
from touchline.ratings import Ensemble, Ratings, distribution, games
from touchline.schemas import Evidence

SIDES = ("home", "draw", "away")


def metrics(name, p, y):
    p = np.array(p)
    y = np.array(y)
    assert len(p) and np.allclose(p.sum(axis=1), 1, atol=0.001)
    pick = p.argmax(axis=1)
    hits = pick == y
    loss = -np.log(np.maximum(p[np.arange(len(y)), y], 1e-15))
    brier = ((p - np.eye(3)[y]) ** 2).sum(axis=1)
    conf = p.max(axis=1)
    ece = sum(
        abs((hits - conf)[(conf * 10).astype(int) == b].sum()) for b in range(11)
    ) / len(p)
    draws = (pick == 1) & (y == 1)
    print(
        f"{name:34} {hits.sum()}/{len(p)} {hits.mean():.2%} log {loss.mean():.4f} Brier {brier.mean():.4f} "
        f"ECE {ece:.3f} draws {p[:, 1].sum():.1f}/{(y == 1).sum()} correct {draws.sum()}/{(pick == 1).sum()}"
    )
    return loss


def compare(first, second):
    diff = first - second
    rng = np.random.default_rng(7)
    means = [rng.choice(diff, len(diff)).mean() for _ in range(2000)]
    print(
        "Paired log loss change, new minus old, descriptive 95% bootstrap interval",
        round(diff.mean(), 4),
        np.quantile(means, [0.025, 0.975]),
    )


def compare_draws(base, updated, y):
    actual = np.array(y) == 1
    for name, p in (("v2", base), ("v3", updated)):
        d = np.asarray(p)[:, 1]
        print(
            name,
            "draw Brier",
            round(np.mean((d - actual) ** 2), 6),
            "binary log loss",
            round(-np.mean(np.where(actual, np.log(d), np.log1p(-d))), 6),
        )
    compare(metrics("Touchline v3", updated, y), metrics("Touchline v2", base, y))
    diff = (np.argmax(updated, axis=1) == y).astype(int) - (
        np.argmax(base, axis=1) == y
    ).astype(int)
    print(
        "Recovered",
        sum(diff > 0),
        "lost",
        sum(diff < 0),
        "accuracy change",
        f"{diff.mean() * 100:+.3f} pp",
    )


def historical(snapshots):
    # End before the benchmark. Schedules are partial, so reconstruct v1 on the same observed teams.
    end = int(min(e.collected_at for e in snapshots).timestamp())
    split = int(datetime(2025, 1, 1, tzinfo=UTC).timestamp())
    unique = {
        g.id: g
        for e in snapshots
        for g in games(e)
        if split - 6 * 365 * 86400 <= g.time < end - 7200
    }
    ordered = sorted(unique.values())
    ratings = Ratings()
    train = list(ratings.walk(g for g in ordered if g.time < split - 7200))
    model = Ensemble(train)
    sample = list(ratings.walk(g for g in ordered if g.time >= split))
    history = defaultdict(lambda: deque(maxlen=200))
    old = {}
    for g in ordered:

        def form(team, g=g):
            recent = [
                (l, x, y)
                for t, l, x, y in history[team]
                if 7200 <= g.time - t <= 730 * 86400
            ]
            same = [r for r in recent if r[0] == g.league]
            selected = (same if len(same) >= 8 else recent)[:12]
            if len(selected) < 5:
                return None
            weights = [0.92**i for i in range(len(selected))]
            return [
                (
                    PRIOR_MATCHES * LEAGUE_PRIOR
                    + sum(w * r[k] for w, r in zip(weights, selected))
                )
                / (PRIOR_MATCHES + sum(weights))
                for k in (1, 2)
            ]

        h, a = form(g.home), form(g.away)
        if h and a and g.time >= split:
            rates = [
                h[0] * a[1] * 1.13 / LEAGUE_PRIOR,
                a[0] * h[1] / 1.13 / LEAGUE_PRIOR,
            ]
            old[g.id] = distribution(np.clip(rates, 0.15, 4.5), 0)
        history[g.home].appendleft((g.time, g.league, g.hg, g.ag))
        history[g.away].appendleft((g.time, g.league, g.ag, g.hg))
    sample = [(g, f) for g, f in sample if g.id in old]
    print(
        "Historical holdout from 2025; training rows",
        len(train),
        "weights",
        model.weights,
        "temperature",
        model.temperature,
    )
    x = [f for g, f in sample]
    y = [1 + (g.hg < g.ag) - (g.hg > g.ag) for g, f in sample]
    old_loss = metrics(
        "Reconstructed recent Poisson", [old[g.id] for g, f in sample], y
    )
    for name, p in zip(
        ("Adjusted Dixon-Coles", "Logistic", "Boosting"), model.parts(x)
    ):
        metrics(name, p, y)
    new = model.probabilities(x)
    print("Draw calibration", model.draw_model.specialist, model.draw_model.weight)
    compare_draws(model.v2(x), new, y)
    compare(metrics("Touchline v3", new, y), old_loss)
    for league in sorted({g.league for g, f in sample}):
        idx = [i for i, (g, f) in enumerate(sample) if g.league == league]
        if len(idx) >= 100:
            metrics(league, new[idx], np.array(y)[idx])


def main():
    snapshots = sorted(
        [
            Evidence.model_validate(json.loads(p.read_bytes())["evidence"])
            for p in Path("data").glob("*/sessions/*/evidence.json")
        ],
        key=lambda e: e.collected_at,
    )
    scores = {
        i: 1 + (int(x) < int(y)) - (int(x) > int(y))
        for i, x, y in re.findall(
            r"gameId/(\d+)\) \| (\d+)-(\d+) \|",
            Path("output/prediction-results.md").read_text(encoding="utf8"),
        )
    }
    historical(snapshots)
    saved = defaultdict(dict)
    for r in json.loads(Path("output/import.json").read_bytes()):
        key = r["variant"] + " " + r["model"]
        saved[key][r["fixture"]["id"]] = r
    print("Frozen pre-match snapshots; replay variants may know outcomes")
    with TemporaryDirectory() as folder:
        new = {}
        reference = {}
        for e in snapshots:
            if e.fixture.id in scores:
                assert e.collected_at < e.fixture.kickoff
                previous, f = compare_versions(e, Path(folder) / "history.db")
                if f:
                    reference[e.fixture.id] = [
                        previous.home,
                        previous.draw,
                        previous.away,
                    ]
                    new[e.fixture.id] = [f.home, f.draw, f.away]
        ids = sorted(scores.keys() & new.keys() & saved["baseline Poisson"].keys())
        print("Coverage", len(ids), "/", len(scores))
        y = [scores[i] for i in ids]
        for key, records in saved.items():
            if not all(i in records for i in ids):
                continue
            if all(records[i]["probabilities"] for i in ids):
                loss = metrics(
                    key,
                    [[records[i]["probabilities"][s] for s in SIDES] for i in ids],
                    y,
                )
                if key == "baseline Poisson":
                    old = loss
            else:
                print(
                    key,
                    sum(SIDES.index(records[i]["pick"]) == scores[i] for i in ids),
                    "/",
                    len(ids),
                    "picks only",
                )
        compare_draws([reference[i] for i in ids], [new[i] for i in ids], y)
        compare(metrics("Touchline v3", [new[i] for i in ids], y), old)


if __name__ == "__main__":
    main()
