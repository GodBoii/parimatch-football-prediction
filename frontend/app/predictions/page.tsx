import { PredictionBoard } from "./board";
import { Striker } from "../striker";

export default function Predictions() {
  return <main className="shell main-content" id="main-content" tabIndex={-1}>
    <header className="page-heading results-title"><h1>Prediction results</h1><Striker /></header>
    <details className="pick-board benchmark">
      <summary>Touchline model · v3 vs v2 · 5,010 historical matches and 40 saved fixtures</summary>
      <p>V3 correctly picked 17 of 49 draw calls and lost 15 previously correct picks. That adds two correct results overall (+0.04 percentage points). Lower log loss and Brier scores are better.</p>
      <div className="pick-scroll">
        <table>
          <thead><tr><th>Test and model</th><th>Correct</th><th>Accuracy</th><th>Log loss</th><th>Brier</th></tr></thead>
          <tbody>{[
            ["Historical · Touchline v2", "2,766 / 5,010", "55.21%", "0.9590", "0.5680"],
            ["Historical · Touchline v3", "2,768 / 5,010", "55.25%", "0.9587", "0.5679"],
            ["Saved · Decision model", "17 / 40", "42.5%", "1.0855", "0.6588"],
            ["Saved · Reasoning model", "17 / 40", "42.5%", "—", "—"],
            ["Saved · Touchline v2", "18 / 40", "45.0%", "1.0630", "0.6400"],
            ["Saved · Touchline v3", "18 / 40", "45.0%", "1.0486", "0.6326"],
          ].map(([name, correct, accuracy, loss, brier]) => <tr key={name}>
            <td>{name}</td><td data-label="Correct">{correct}</td><td data-label="Accuracy">{accuracy}</td>
            <td data-label="Log loss">{loss}</td><td data-label="Brier">{brier}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>V2 never picked a draw. V3 picked 47 of its 49 draws in LALIGA 2. Both models missed all 15 draws in the 40 saved fixtures. These selected schedules provide limited evidence of an improvement across leagues.</p>
    </details>
    <PredictionBoard />
  </main>;
}
