import type { ModelComparison } from "../../api";

const failureMessages = {
  missing_key: "API key missing from backend configuration.",
  insufficient_context: "This fixture has fewer than two context sections to rank.",
  timeout: "The request timed out.",
  invalid_response: "The model returned no valid ranking.",
  provider_error: "The provider request failed. Check the backend logs.",
};

export function ModelComparisonPanel({ comparison, drivers }: { comparison: ModelComparison; drivers: string[] }) {
  const { gemini, openrouter } = comparison;
  let agreement: string | undefined;
  if (gemini.status === "ranked" && openrouter.status === "ranked") {
    const baselineOrder = openrouter.order;
    if (gemini.order.every((section, index) => section === baselineOrder[index])) {
      agreement = "Both models ranked the sections in the same order.";
    } else if (gemini.order[0] === baselineOrder[0]) {
      agreement = "Both models picked the same first section and differed on the rest.";
    } else {
      agreement = "The models picked different first sections.";
    }
  }

  return <section className="analysis-panel model-comparison" aria-labelledby="comparison-title">
    <h2 id="comparison-title">Model comparison</h2>
    <p>{agreement ?? "Rankings use the same match context when both models are available."}</p>
    <div className="comparison-grid">
      {([["Gemini Decision 1", gemini], ["OpenRouter LLM", openrouter]] as const).map(([title, result]) => (
        <section className="comparison-result" key={title}>
          <h3>{title}</h3>
          <p className="comparison-model">{result.model}</p>
          {result.latency_ms !== null && <p className="comparison-model">{result.latency_ms.toLocaleString()} ms response time</p>}
          {result.status === "unavailable" ? <p>{failureMessages[result.reason]}</p> : <>
            {result.usage && <p className="comparison-model">
              {result.usage.input_tokens.toLocaleString()} input tokens · {result.usage.completion_tokens.toLocaleString()} output tokens
            </p>}
            {result.probabilities && <p className="comparison-model">Percentages show how likely each section was to be the model’s first choice.</p>}
            <ol>
              {result.order.map((index) => {
                const probability = result.probabilities?.[index];
                return <li key={index}>
                  {probability !== undefined && <strong>{probability.toLocaleString(undefined, { style: "percent", maximumFractionDigits: 1 })} </strong>}
                  {drivers[index]}
                </li>;
              })}
            </ol>
          </>}
        </section>
      ))}
    </div>
  </section>;
}
