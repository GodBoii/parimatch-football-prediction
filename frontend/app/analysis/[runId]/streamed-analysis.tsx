"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CalendarDays, Check, ChevronLeft, CircleAlert, Clock3, MapPin, Radar } from "lucide-react";
import { api, isActive, parseRun, type Result, type Run } from "../../api";
import { ForecastView, Kickoff, RunProgress } from "../../analysis";
import { snapshot, models } from "../../snapshot";
import { PredictionBoard } from "../../predictions/board";
import { Crest } from "../../match-ui";
import { MatchEvidence } from "./match-evidence";
import { ModelComparisonPanel } from "./model-comparison";

type View = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; run: Run };

const progressLabels: Record<Run["stage"], string> = {
  fixture: "Verifying the match",
  evidence: "Gathering football evidence",
  forecast: "Calculating probabilities",
  analysis: "Reviewing the evidence",
};

const toolLabels = {
  get_forecast: "Review forecast and probabilities",
  get_recent_results: "Read detailed recent results",
  get_squad_context: "Review squad and team news",
  get_team_history: "Review historical results and fixture spacing",
  get_venue_weather: "Check stadium and kickoff weather",
  get_polymarket_context: "Compare Polymarket prices",
};

function FormSummary({ team, matches }: { team: string; matches: Result[] }) {
  const wins = matches.filter((match) => match.goals_for > match.goals_against).length;
  const draws = matches.filter((match) => match.goals_for === match.goals_against).length;
  const losses = matches.length - wins - draws;
  return <div className="activity-team"><strong>{team}</strong><span>{matches.length} matches · {wins}W {draws}D {losses}L</span></div>;
}

function AnalysisActivity({ run }: { run: Run }) {
  const { evidence, tools } = run;
  const waiting = isActive(run) && !run.analysis;
  return <details className="agent-activity" open={waiting}>
    <summary>Evidence and agent activity</summary>
    <div className="activity-body">
      <RunProgress stage={run.stage} complete={!isActive(run) && run.status === "completed"} />
      {evidence && <div className="activity-form">
        <FormSummary team={run.fixture.home.name} matches={evidence.home_results} />
        <FormSummary team={run.fixture.away.name} matches={evidence.away_results} />
      </div>}
      {tools.length > 0 && <ul className="activity-tools" aria-label="Agent tool activity">
        {tools.map((tool) => <li key={tool.id}>
          {tool.status === "completed" ? <Check size={15} /> : tool.status === "failed" ? <CircleAlert size={15} /> : <Clock3 size={15} />}
          <span>{toolLabels[tool.name]}</span><small>{tool.status}</small>
        </li>)}
      </ul>}
      {evidence && <MatchEvidence evidence={evidence} home={run.fixture.home.name} away={run.fixture.away.name} />}
    </div>
  </details>;
}

function RunNarrative({ run }: { run: Run }) {
  const active = isActive(run);
  const report = "report" in run ? run.report : null;
  const fallback = "report_status" in run && run.report_status === "fallback";
  return (
    <>
      {"message" in run && run.message && <p className="notice" role={run.status === "failed" ? "alert" : "status"}>
        <CircleAlert size={17} />{run.message}
      </p>}
      <AnalysisActivity run={run} />
      {active && !run.analysis && run.stage === "analysis" && <p className="model-wait"><span aria-hidden="true" />The forecast is ready. Reviewing the evidence.</p>}
      {run.analysis && <div className={`analysis-prose${active ? " writing" : ""}`}>{run.analysis}</div>}
      {fallback && <p className="stream-fallback">
        {run.analysis ? "The AI stream ended early. The probabilities and model summary are available below." : "The AI explanation is unavailable. Here’s the model summary."}
      </p>}
      {report && <div className="analysis-prose legacy-report">
        <p>{report.summary}</p>
        <ul>{report.drivers.map((driver, index) => <li key={index}>{driver}</li>)}</ul>
        {report.uncertainties.length > 0 && <p className="uncertainty">{report.uncertainties.join(" ")}</p>}
      </div>}
      {run.usage && <dl className="model-usage" aria-label="Model token usage">
        <div><dt>Input tokens</dt><dd>{run.usage.input_tokens.toLocaleString()}</dd></div>
        <div><dt>Completion tokens</dt><dd>{run.usage.completion_tokens.toLocaleString()}</dd></div>
        <div><dt>Reasoning tokens</dt><dd>{run.usage.reasoning_tokens?.toLocaleString() ?? "Not reported"}</dd></div>
      </dl>}
    </>
  );
}

export function StreamedAnalysis({ runId }: { runId: string }) {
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
          setView({ kind: "error", message: "The backend sent an unexpected analysis update." });
        }
      };
      stream.onerror = () => {
        if (stream?.readyState === EventSource.CONNECTING) {
          setReconnecting(true);
        } else if (stream?.readyState === EventSource.CLOSED) {
          setView({ kind: "error", message: "The analysis stream disconnected. Reopen the saved run to retry." });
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
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const status = run && (isActive(run)
    ? run.analysis ? "Streaming response" : progressLabels[run.stage]
    : run.status === "completed" ? "Analysis complete" : "Analysis ended");

  return (
    <main className="shell run-page" id="main-content" tabIndex={-1}>
      <div className="report-nav"><Link href={saved ? "/?source=saved" : "/"} className="back-link"><ChevronLeft size={18} /> Fixtures</Link>
        <Link href="/predictions" className="back-link">Prediction results</Link>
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
      {saved && <div className="run-grid">
        <article className="analysis-panel votes">
          <h2>Model picks</h2>
          <p>Saved forecast · {new Date(saved.created).toLocaleDateString()} · Regulation time</p>
          {saved.picks.map((pick, i) => <div key={models[i]}>
            <span>{models[i]}</span><strong>{pick === "draw" ? "Draw" : saved.fixture[pick].name + " win"}</strong>
          </div>)}
          <a href={saved.fixture.source_url} target="_blank" rel="noreferrer">View fixture on ESPN ↗</a>
        </article>
        <aside className="analysis-panel run-forecast">
          <div className="run-forecast-header"><h2>Prediction</h2><span className="market-label">90 MIN</span></div>
          <ForecastView run={{fixture: saved.fixture, evidence: null, forecast: {
            ...saved.chances, most_likely: saved.picks[0], model: models[0],
          }}} />
        </aside>
      </div>}
      {!saved && view.kind === "loading" && <p className="list-state" role="status">Opening analysis…</p>}
      {view.kind === "error" && <div className="list-state" role="alert">
        <CircleAlert size={18} /><p>{view.message}</p><button className="small-button" onClick={() => {
          setReconnecting(false);
          setView({ kind: "loading" });
          setAttempt((previous) => previous + 1);
        }}>Retry</button>
      </div>}
      {run && <div className="run-grid">
        <article className="analysis-panel run-transcript" aria-labelledby="transcript-title">
          <div className="panel-header">
            <span className="panel-icon"><Radar size={19} aria-hidden="true" /></span>
            <h2 id="transcript-title">Match analysis</h2>
            <span className="stream-status" role="status">{reconnecting ? "Reconnecting…" : status}</span>
          </div>
          <div className="transcript-body"><RunNarrative run={run} /></div>
        </article>
        <aside className="analysis-panel run-forecast" aria-labelledby="run-forecast-title">
          <div className="run-forecast-header"><h2 id="run-forecast-title">Statistical baseline</h2><span className="market-label">90 MIN</span></div>
          {run.forecast || run.evidence
            ? <ForecastView run={run} />
            : <p className="forecast-pending">{isActive(run) ? "Probabilities will appear once the model has enough evidence." : "No prediction is available for this run."}</p>}
        </aside>
        {"report" in run && run.report && run.comparison && <ModelComparisonPanel comparison={run.comparison} drivers={run.report.drivers} />}
      </div>}
      {fixture && (saved || (run && !isActive(run))) && <PredictionBoard fixtureId={fixture.id} />}
    </main>
  );
}
