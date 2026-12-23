"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, ChevronLeft, CircleAlert, MapPin } from "lucide-react";
import { api, isActive, parseRun, type Run } from "../../api";
import { Kickoff, ForecastView, RunProgress } from "../../analysis";
import { localDate } from "../../dates";
import { snapshot } from "../../snapshot";
import { MatchPage, MatchReport } from "../report";
import { Crest } from "../../match-ui";
import { MatchEvidence } from "./match-evidence";


type View = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; run: Run };

const progressLabels: Record<Run["stage"], string> = {
  fixture: "Verifying the match",
  evidence: "Gathering football evidence",
  forecast: "Calculating probabilities",
  analysis: "Reviewing the evidence",
};

export function AnalysisRoute() {
  const path = usePathname();
  const runId = path.split("/")[2] ?? "";
  if (/^match-\d{1,16}$/.test(runId)) return <MatchPage key={runId} id={runId.slice(6)} />;
  if (!/^(?:saved-\d{1,16}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.test(runId)) {
    return <main id="main-content" className="shell list-state">Invalid analysis link. <Link href="/">Fixtures</Link></main>;
  }
  return <StreamedAnalysis key={runId} runId={runId} />;
}

function StreamedAnalysis({ runId }: { runId: string }) {
  const saved = snapshot.find(item => runId === "saved-" + item.fixture.id);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [reconnecting, setReconnecting] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (saved) return;
    const controller = new AbortController();
    let stream: EventSource | undefined;

    api.run(runId, controller.signal).then((run) => {
      if (controller.signal.aborted) return;
      setView({ kind: "ready", run });
      if (!isActive(run)) return;

      stream = new EventSource(api.streamUrl(runId));
      stream.onmessage = (event: MessageEvent<string>) => {
        try {
          const payload: unknown = JSON.parse(event.data);
          const snapshot = parseRun(payload);
          setView({ kind: "ready", run: snapshot });
          setReconnecting(false);
          if (!isActive(snapshot)) stream?.close();
        } catch {
          stream?.close();
          setView({ kind: "error", message: "Couldn’t refresh this match. Please try again." });
        }
      };
      stream.onerror = () => {
        if (stream?.readyState === EventSource.CONNECTING) {
          setReconnecting(true);
        } else if (stream?.readyState === EventSource.CLOSED) {
          setView({ kind: "error", message: "Connection lost. Reopen the match to try again." });
        }
      };
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setView({ kind: "error", message: error instanceof Error ? error.message : "Unable to load this run." });
      }
    });

    return () => {
      controller.abort();
      stream?.close();
    };
  }, [runId, attempt, saved]);

  const run = view.kind === "ready" ? view.run : null;
  const fixture = saved?.fixture ?? run?.fixture;
  const returnTo = new URLSearchParams();
  if (saved) returnTo.set("source", "saved");
  if (fixture) {
    returnTo.set("fixture", fixture.id);
    if (!saved) returnTo.set("day", localDate(new Date(fixture.kickoff)));
  }
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <main className="shell run-page" id="main-content" tabIndex={-1}>
      <div className="report-nav"><Link prefetch={false} href={returnTo.size ? "/?" + returnTo : "/"} className="back-link"><ChevronLeft size={18} /> Fixtures</Link>
        <Link prefetch={false} href={saved ? "/predictions?source=saved" : "/predictions"} className="back-link">Prediction results</Link>
      </div>
      {fixture ? <header className="run-heading">
        <p className="run-competition">{fixture.competition}</p>
        <div className="run-title">
          <Crest team={fixture.home} large />
          <h1>{fixture.home.name} <span>vs</span> {fixture.away.name}</h1>
          <Crest team={fixture.away} large />
        </div>
        <div className="run-meta">
          <span><CalendarDays size={15} /><Kickoff fixture={fixture} timezone={timezone} /></span>
          {fixture.venue && <span><MapPin size={15} />{fixture.venue}</span>}
        </div>
      </header> : <h1 className="run-placeholder-title">Match analysis</h1>}
      {!saved && view.kind === "loading" && <p className="list-state" role="status">Opening analysis…</p>}
      {view.kind === "error" && <div className="list-state" role="alert">
        <CircleAlert size={18} /><p>{view.message}</p><button className="small-button" onClick={() => {
          setReconnecting(false);
          setView({ kind: "loading" });
          setAttempt((previous) => previous + 1);
        }}>Retry</button>
      </div>}
      {run && isActive(run) && <section className="analysis-panel votes">
        <h2 role="status">{reconnecting ? "Reconnecting…" : progressLabels[run.stage]}</h2>
        <RunProgress stage={run.stage} />
      </section>}
      {run?.status === "failed" && <p role="alert">The analysis couldn’t be completed. Please try again before kickoff.</p>}
      {run?.status === "insufficient" && <p>There aren’t enough recent matches for a prediction.</p>}
      {fixture && (saved || (run && !isActive(run))) && <MatchReport id={fixture.id} saved={saved} embedded/>}
      {run?.evidence && !isActive(run) && <section className="review-activity">
        <h2>Match details</h2>
        <MatchEvidence evidence={run.evidence} home={run.fixture.home.name} away={run.fixture.away.name} />
        {run.forecast && <details><summary>Recent form and odds</summary><ForecastView run={run}/></details>}
      </section>}
    </main>
  );
}
