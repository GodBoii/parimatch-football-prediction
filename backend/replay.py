"""Run from the workspace root. Retrospective inputs come only from frozen pre-match snapshots."""

import asyncio
import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from time import monotonic

import httpx
from dotenv import load_dotenv
from touchline.picks import MODELS, MUSE, decide, enrich, independent
from touchline.schemas import Evidence

OUTPUT = Path("output/experiments")


async def replay(model: str, variant: str) -> None:
    failures = 0
    last = 0
    async with httpx.AsyncClient(timeout=75) as client:
        for path in sorted(Path("data").glob("*/sessions/*/evidence.json")):
            raw = json.loads(path.read_bytes())
            e = Evidence.model_validate(raw["evidence"])
            f = e.fixture
            if e.collected_at >= f.kickoff or f.id != path.parent.name:
                raise ValueError(path)
            output = OUTPUT / f"{f.id}-{variant}-{model.split('/')[-1].split(':')[0]}.json"
            if output.exists():
                continue
            facts = independent(raw["input"])
            if variant == "enriched":
                facts["observations"] = enrich(e)
            await asyncio.sleep(max(0, last + (3.3 if model == MUSE else 2.2) - monotonic()))
            last = monotonic()
            start = datetime.now(UTC)
            try:
                pick, probs = await decide(client, model, facts)
            except (httpx.HTTPError, KeyError, TypeError, ValueError, IndexError, AttributeError) as error:
                status = (
                    error.response.status_code
                    if isinstance(error, httpx.HTTPStatusError)
                    else type(error).__name__
                )
                detail = error.response.text[:450] if status == 429 else ""
                print(f.id, variant, model, status, detail, flush=True)
                failures += 1
                if failures >= 3 or status in (401, 402, 403, 404):
                    return
                await asyncio.sleep(12 if status == 429 else 2)
                continue
            failures = 0
            now = datetime.now(UTC)
            if start < f.kickoff <= now:
                continue
            row = {
                "fixture": f.model_dump(mode="json"),
                "variant": variant,
                "model": model,
                "pick": pick,
                "probabilities": probs,
                "created": now.isoformat(),
                "facts": facts,
            }
            temp = output.with_suffix(".tmp")
            temp.write_text(json.dumps(row, ensure_ascii=False), encoding="utf-8")
            temp.replace(output)
            print(f.id, variant, model, pick, flush=True)


async def main() -> None:
    load_dotenv(Path(".env"))
    OUTPUT.mkdir(parents=True, exist_ok=True)

    async def worker(model: str) -> None:
        for variant in sys.argv[1:] or ["independent", "enriched"]:
            if variant not in ("independent", "enriched"):
                raise ValueError(variant)
            await replay(model, variant)

    await asyncio.gather(*(worker(model) for model in MODELS))


if __name__ == "__main__":
    asyncio.run(main())
