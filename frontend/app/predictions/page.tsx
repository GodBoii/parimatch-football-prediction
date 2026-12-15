import Link from "next/link";
import { PredictionBoard } from "./board";

export default function Predictions() {
  return <main className="shell main-content" id="main-content" tabIndex={-1}>
    <div className="report-nav"><Link className="back-link" href="/">← Match centre</Link></div>
    <header className="page-heading"><h1>Prediction results</h1></header>
    <PredictionBoard />
  </main>;
}
