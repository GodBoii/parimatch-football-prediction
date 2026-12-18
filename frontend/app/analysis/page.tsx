import type { Metadata } from "next";
import { AnalysisRoute } from "./[runId]/streamed-analysis";

export const metadata: Metadata = { title: "Match analysis | Touchline" };

export default function AnalysisPage() {
  return <AnalysisRoute />;
}
