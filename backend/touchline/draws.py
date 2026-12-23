"""Estimate the probability of a level score independently of which team wins."""

import numpy as np
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler


def draw_features(rows):
    x = np.asarray(rows)
    # The first 17 inputs are the frozen v2 design. Preserve its exact training matrix.
    home, away, edge, average, league = x[:, :5].T
    strength = x[:, 7] + 2 * edge
    return np.column_stack(
        (
            home + away,
            average,
            league,
            abs(home - away),
            (home - away) ** 2,
            abs(strength),
            strength**2,
            abs(x[:, 14] + edge),
            x[:, 15:],
        )
    )


class DrawModel:
    def __init__(self, x, y, validation, labels, base):
        self.specialist = None
        self.weight = 0.0
        if len(x) < 800:
            return
        train = draw_features(x)
        valid = draw_features(validation)
        actual = labels == 1

        def loss(p):
            return -np.mean(np.where(actual, np.log(p), np.log1p(-p)))

        best = loss(base)
        for candidate in (
            make_pipeline(StandardScaler(), LogisticRegression(C=0.05, max_iter=300)),
            GradientBoostingClassifier(
                n_estimators=45,
                max_depth=2,
                min_samples_leaf=60,
                learning_rate=0.06,
                random_state=0,
            ),
        ):
            candidate.fit(train, y == 1)
            estimate = candidate.predict_proba(valid)[:, 1]
            for w in (0.25, 0.5, 0.75, 1.0):
                score = loss((1 - w) * base + w * estimate)
                if score < best:
                    best, self.specialist, self.weight = score, candidate, w

    def adjust(self, rows, base):
        if self.specialist is None:
            return base
        draw = self.specialist.predict_proba(draw_features(rows))[:, 1]
        draw = (1 - self.weight) * base[:, 1] + self.weight * draw
        # Preserve the relative odds of home vs away conditional on a decisive result.
        result = base.copy()
        result[:, 1] = draw
        result[:, [0, 2]] *= ((1 - draw) / (base[:, 0] + base[:, 2]))[:, None]
        return result
