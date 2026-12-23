import { PredictionBoard } from "./board";
import { Striker } from "../striker";

export default function Predictions() {
  return <main className="shell main-content" id="main-content" tabIndex={-1}>
    <header className="page-heading results-title"><h1>Prediction results</h1><Striker /></header>
    <details className="pick-board benchmark">
      <summary>Touchline v2 backtest · 5,010 historical matches and 40 saved fixtures</summary>
      <p>From January 2025 through the archive cutoff in December 2026, Touchline got 54 more results right than the reconstructed baseline. These schedules cover selected teams. Lower log loss and Brier scores are better.</p>
      <div className="pick-scroll">
        <table>
          <thead><tr><th>Test and model</th><th>Correct</th><th>Accuracy</th><th>Log loss</th><th>Brier</th></tr></thead>
          <tbody>{[
            ["Historical · Recent form", "2,712 / 5,010", "54.13%", "0.9843", "0.5844"],
            ["Historical · Touchline v2", "2,766 / 5,010", "55.21%", "0.9590", "0.5680"],
            ["Saved · Recent form", "17 / 40", "42.5%", "1.0260", "0.6151"],
            ["Saved · Gemini", "17 / 40", "42.5%", "1.0855", "0.6588"],
            ["Saved · Muse Ember", "17 / 40", "42.5%", "—", "—"],
            ["Saved · Touchline v2", "18 / 40", "45.0%", "1.0630", "0.6400"],
          ].map(([name, correct, accuracy, loss, brier]) => <tr key={name}>
            <td>{name}</td><td data-label="Correct">{correct}</td><td data-label="Accuracy">{accuracy}</td>
            <td data-label="Log loss">{loss}</td><td data-label="Brier">{brier}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>On the 40 frozen pre-match snapshots, v2 got one more pick right but scored worse on probability quality. Muse saved picks only. Neither test saw v2 rank a draw first. These offline tests are separate from live results.</p>
    </details>
    <PredictionBoard />
  </main>;
}
