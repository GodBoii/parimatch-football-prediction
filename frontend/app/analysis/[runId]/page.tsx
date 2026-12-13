import type { Metadata } from "next";
import { StreamedAnalysis } from "./streamed-analysis";

export const metadata: Metadata = { title: "Match analysis | Touchline" };

export default async function AnalysisPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  return <StreamedAnalysis key={runId} runId={runId} />;
}
