import { PredictionBoard } from "./board";
import { Striker } from "../striker";

export default function Predictions() {
  return <main className="shell main-content" id="main-content" tabIndex={-1}>
    <header className="page-heading results-title"><h1>Prediction results</h1><Striker /></header>
    <PredictionBoard />
  </main>;
}
