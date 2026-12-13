from math import isclose
from typing import Annotated, Literal

import httpx
from pydantic import BaseModel, Field

from .schemas import ModelUsage

MODEL = "gemini-decision-1"
ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/decisions"
Probability = Annotated[float, Field(strict=True, ge=0, le=1)]


class ChoiceAnswer(BaseModel):
    type: Literal["choice"]
    choice: str
    probabilities: dict[str, Probability]


class DecisionUsage(BaseModel):
    total_input_tokens: int = Field(ge=0)
    total_output_tokens: int = Field(default=0, ge=0)


class DecisionResponse(BaseModel):
    answers: dict[str, ChoiceAnswer]
    usage: DecisionUsage | None = None


async def rank_context(
    client: httpx.AsyncClient, key: str, brief: str, context_ids: set[int], instructions: str,
) -> tuple[list[int], dict[int, float], ModelUsage | None] | None:
    options = {f"section_{index}": index for index in sorted(context_ids)}
    response = await client.post(
        ENDPOINT,
        headers={"x-goog-api-key": key},
        json={
            "model": MODEL,
            "input": brief,
            "questions": {"relevance": {
                "type": "choice",
                "instructions": f"{instructions} Which section should appear first after recent form?",
                "criteria": {key: f"Context section {index} in the input." for key, index in options.items()},
            }},
        },
    )
    response.raise_for_status()
    decision = DecisionResponse.model_validate_json(response.content)
    answer = decision.answers.get("relevance")
    if answer is None or answer.choice not in options or answer.probabilities.keys() != options.keys():
        return None
    scores = answer.probabilities
    if not isclose(sum(scores.values()), 1, abs_tol=0.005) or scores[answer.choice] != max(scores.values()):
        return None
    # Preserve the provider's winner on ties, then keep the local order for equally scored sections.
    order = sorted(options, key=lambda key: (-scores[key], key != answer.choice, options[key]))
    usage = ModelUsage(
        input_tokens=decision.usage.total_input_tokens,
        completion_tokens=decision.usage.total_output_tokens,
    ) if decision.usage else None
    return [options[key] for key in order], {index: scores[key] for key, index in options.items()}, usage
