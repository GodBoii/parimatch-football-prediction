"""Point-in-time team ratings. Only completed football scores enter the training table."""

import sqlite3
from collections import defaultdict, deque
from contextlib import closing
from dataclasses import dataclass, field
from datetime import timedelta
from itertools import groupby
from math import exp, log
from pathlib import Path
from typing import NamedTuple

import numpy as np
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression

from .draws import DrawModel
from .schemas import Evidence


class Game(NamedTuple):
    time: int
    id: str
    league: str
    home: str
    away: str
    hg: int
    ag: int


def games(e: Evidence):
    for team, history, recent in (
        (e.fixture.home, e.home_history, e.home_results),
        (e.fixture.away, e.away_history, e.away_results),
    ):
        for r in [*(history.matches if history else []), *recent]:
            if (
                r.id == e.fixture.id
                or not r.opponent_id
                or r.opponent_id == team.id
                or r.venue_side not in ("home", "away")
                or r.finish != "regulation"
                or min(r.goals_for, r.goals_against) < 0
                or r.kickoff + timedelta(hours=2)
                > min(e.fixture.kickoff, e.collected_at)
            ):
                continue
            h, a, x, y = team.id, r.opponent_id, r.goals_for, r.goals_against
            if r.venue_side == "away":
                h, a, x, y = a, h, y, x
            yield Game(int(r.kickoff.timestamp()), r.id, r.competition, h, a, x, y)


def archive(path: Path, e: Evidence) -> list[Game]:
    cutoff = int(e.collected_at.timestamp())
    with closing(sqlite3.connect(path, timeout=10)) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS football_results (
            played INTEGER, id TEXT PRIMARY KEY, league TEXT, home TEXT, away TEXT,
            hg INTEGER, ag INTEGER, observed INTEGER)""")
        db.executemany(
            "INSERT OR IGNORE INTO football_results VALUES (?,?,?,?,?,?,?,?)",
            [(*g, cutoff) for g in games(e)],
        )
        return [
            Game(*row)
            for row in db.execute(
                """
            SELECT played,id,league,home,away,hg,ag FROM football_results
            WHERE observed<=? AND played BETWEEN ? AND ? AND id<>? ORDER BY played,id
        """,
                (cutoff, cutoff - 6 * 365 * 86400, cutoff - 7200, e.fixture.id),
            )
        ]


@dataclass
class Team:
    elo: float = 0
    attack: float = 0
    defense: float = 0
    last: int = 0
    totals: deque = field(default_factory=lambda: deque(maxlen=20))
    form: deque = field(default_factory=lambda: deque(maxlen=20))

    def features(self, t):
        days = (t - self.last) / 86400 if self.last else 365
        decay = exp(-max(0, days - 30) / 270)
        recent = list(self.form)
        return [
            decay * self.elo,
            decay * self.attack,
            decay * self.defense,
            max(0, 5 - days) / 5,
            *(decay * sum(recent[-n:]) / (n + 4) for n in (3, 5, 10, 20)),
        ]


class Ratings:
    def __init__(self):
        self.teams = defaultdict(Team)
        self.leagues = defaultdict(lambda: [0, 0, 0, 0])

    def features(self, t, league, home, away, neutral=False):
        n, hx, ax, draws = self.leagues[league]
        base = (hx + ax + 132) / (2 * n + 100)
        edge = 0 if neutral else max(-0.15, min(0.4, (hx - ax + 24) / (2 * n + 160)))
        h, a = self.teams[home].features(t), self.teams[away].features(t)

        def rate(mean, attack, defense):
            return max(0.2, min(4, mean * exp(0.55 * (attack - defense))))

        x, y = rate(base + edge, h[1], a[2]), rate(base - edge, a[1], h[2])
        histories = [self.teams[k] for k in (home, away)]
        played = sum(len(team.form) for team in histories)
        return [
            x,
            y,
            edge,
            base,
            (draws + 26) / (n + 100),
            abs(x - y),
            abs(h[0] - a[0]),
            *(u - v for u, v in zip(h, a)),
            h[1] + a[1],
            h[2] + a[2],
            (sum(team.form.count(0) for team in histories) + 10) / (played + 40),
            (sum(sum(team.totals) for team in histories) + 40 * base) / (played + 20),
            (sum(sum(t <= 1 for t in team.totals) for team in histories) + 5)
            / (played + 20),
        ]

    def update(self, g, features):
        h, a = self.teams[g.home], self.teams[g.away]
        x, y, edge = features[:3]
        change = 0.12 * (
            (g.hg > g.ag)
            + 0.5 * (g.hg == g.ag)
            - 1 / (1 + exp(-features[7] - 2 * edge))
        )
        for team, delta, scored, conceded, gf, ga in (
            (h, change, g.hg, g.ag, x, y),
            (a, -change, g.ag, g.hg, y, x),
        ):
            elo, att, defense = team.features(g.time)[:3]
            team.elo = elo + delta
            team.attack = 0.97 * att + 0.065 * (min(scored, 5) - gf)
            team.defense = 0.97 * defense + 0.065 * (ga - min(conceded, 5))
            team.totals.append(min(scored + conceded, 8))
            team.form.append(max(-4, min(4, scored - conceded)))
            team.last = g.time
        league = self.leagues[g.league]
        league[0] += 1
        league[1] += g.hg
        league[2] += g.ag
        league[3] += g.hg == g.ag

    def walk(self, ordered):
        for _, batch in groupby(ordered, key=lambda g: g.time):
            rows = [(g, self.features(g.time, g.league, g.home, g.away)) for g in batch]
            for g, f in rows:
                if min(len(self.teams[k].form) for k in (g.home, g.away)) >= 5:
                    yield g, f
            for g, f in rows:
                self.update(g, f)


def distribution(features, rho):
    x, y = features[:2]

    def mass(rate):
        p = [exp(-rate)]
        for i in range(1, 20):
            p.append(p[-1] * rate / i)
        return p

    h, a = mass(x), mass(y)
    # Dixon-Coles transfers equal mass between the four lowest scorelines.
    shift = rho * x * y * h[0] * a[0]
    win = sum(p * sum(a[:i]) for i, p in enumerate(h)) + shift
    draw = sum(u * v for u, v in zip(h, a)) - 2 * shift
    return [win, draw, 1 - win - draw]


def fit_rho(rows):
    def loss(rho):
        return -sum(
            log(
                {
                    (0, 0): 1 - x * y * rho,
                    (1, 0): 1 + y * rho,
                    (0, 1): 1 + x * rho,
                    (1, 1): 1 - rho,
                }[score]
            )
            for x, y, score in low
        )

    low = [(f[0], f[1], (g.hg, g.ag)) for g, f in rows if max(g.hg, g.ag) <= 1]
    return min((0, -0.03, -0.06, -0.09, -0.12, 0.03), key=loss)


class Ensemble:
    def __init__(self, rows):
        self.n = len(rows)
        self.rho = 0
        self.models = []
        self.weights = np.array([1.0])
        self.temperature = 1
        self.draw_model = None
        if len(rows) < 400:
            return
        split = rows[int(0.8 * len(rows))][0].time
        train = [(g, f) for g, f in rows if g.time < split]
        valid = [(g, f) for g, f in rows if g.time >= split]

        def arrays(sample):
            return np.array([f for _, f in sample]), np.array(
                [1 + (g.hg < g.ag) - (g.hg > g.ag) for g, _ in sample]
            )

        x, y = arrays(train)
        if len(set(y)) < 3:
            return
        original = np.ascontiguousarray(x[:, :17])
        self.rho = fit_rho(train)
        self.models = [
            LogisticRegression(C=0.25, max_iter=400).fit(original, y),
            GradientBoostingClassifier(
                n_estimators=32,
                max_depth=2,
                min_samples_leaf=35,
                learning_rate=0.07,
                random_state=0,
            ).fit(original, y),
        ]
        vx, vy = arrays(valid)
        parts = self.parts(vx)
        # Choose blend and temperature only on the trailing calibration period.
        best = float("inf")
        for w in (
            [0.4, 0.4, 0.2],
            [0.65, 0.25, 0.1],
            [0.2, 0.6, 0.2],
            [0.25, 0.25, 0.5],
            [1, 0, 0],
        ):
            p = np.tensordot(w, parts, axes=1)
            for temp in (1, 1.1, 0.9, 1.25, 0.8):
                q = p ** (1 / temp)
                q /= q.sum(axis=1, keepdims=True)
                loss = -np.log(q[np.arange(len(vy)), vy]).mean()
                if loss < best:
                    best, self.weights, self.temperature = loss, np.array(w), temp

        self.draw_model = DrawModel(x, y, vx, vy, self.v2(vx)[:, 1])

    def parts(self, x):
        x = np.ascontiguousarray(np.asarray(x)[:, :17])
        return np.array(
            [
                [distribution(f, self.rho) for f in x],
                *(m.predict_proba(x) for m in self.models),
            ]
        )

    def v2(self, x):
        p = np.tensordot(self.weights, self.parts(x), axes=1) ** (1 / self.temperature)
        return p / p.sum(axis=1, keepdims=True)

    def probabilities(self, x):
        base = self.v2(x)
        return self.draw_model.adjust(x, base) if self.draw_model else base
