import type { Metadata } from "next";
import { StreamedAnalysis } from "./streamed-analysis";
import { MatchPage } from "../report";

export const metadata: Metadata = { title: "Match analysis | Touchline" };

export default async function AnalysisPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  if (/^match-\d{1,16}$/.test(runId)) return <MatchPage id={runId.slice(6)} />;
  return <StreamedAnalysis key={runId} runId={runId} />;
}
