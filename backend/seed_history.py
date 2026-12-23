"""Seed the football-only archive from private snapshots. Never import forecasts or prices."""

import json
import os
from pathlib import Path

from touchline.ratings import archive
from touchline.schemas import Evidence


def seed(path, root):
    path.parent.mkdir(parents=True, exist_ok=True)
    snapshots = sorted(
        (
            Evidence.model_validate(json.loads(p.read_bytes())["evidence"])
            for p in root.glob("*/sessions/*/evidence.json")
        ),
        key=lambda e: e.collected_at,
    )
    if not snapshots:
        raise ValueError("No archived evidence found")
    for e in snapshots:
        if e.collected_at >= e.fixture.kickoff:
            raise ValueError("Late snapshot")
        rows = archive(path, e)
    print(len(rows), "eligible matches as of the last snapshot")


if __name__ == "__main__":
    seed(Path(os.environ.get("DATABASE_PATH", "data/touchline.sqlite3")), Path("data"))
