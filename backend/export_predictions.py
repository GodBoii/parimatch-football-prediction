"""Build the validated private import file. Never export provider headers or responses."""

import json
from pathlib import Path

from pydantic import TypeAdapter
from touchline.benchmarks import Entry
from touchline.picks import MODELS, Probabilities
from touchline.schemas import Fixture


def originals(folder: Path) -> list[Entry]:
    raw = json.loads((folder / "evidence.json").read_bytes())["input"]
    fixture = Fixture.model_validate(json.loads((folder / "evidence.json").read_bytes())["evidence"]["fixture"])
    rows = []
    for label, model in zip(("gemini", "muse"), MODELS, strict=True):
        session = json.loads((folder / f"{label}.json").read_bytes())
        if session["model"] != model or session["fixture_id"] != fixture.id:
            raise ValueError(folder)
        rows.append(
            Entry(
                fixture=fixture,
                model=model,
                variant="original",
                created=session["saved_at"],
                pick=session["outcome"],
                probabilities=session["probabilities"],
                facts=raw,
            )
        )
    forecast = raw["poisson_90_minute_baseline"]
    rows.append(
        Entry(
            fixture=fixture,
            model="Poisson",
            variant="baseline",
            created=raw["snapshot_time"],
            pick=forecast["most_likely"],
            facts=raw,
            probabilities=Probabilities(**{s: forecast[s] for s in ("home", "draw", "away")}),
        )
    )
    return rows


if __name__ == "__main__":
    records = [r for path in Path("data").glob("*/sessions/*/evidence.json") for r in originals(path.parent)]
    records.extend(Entry.model_validate_json(p.read_bytes()) for p in Path("output/experiments").glob("*.json"))
    Path("output").mkdir(exist_ok=True)
    Path("output/import.json").write_bytes(TypeAdapter(list[Entry]).dump_json(records))
    print(len(records), "validated predictions")
