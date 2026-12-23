import { useState } from "react";
import { Activity, Check, ExternalLink } from "lucide-react";
import type { Fixture, Result, Run } from "./api";


const stages = [
  { name: "fixture", label: "Verify fixture" },
  { name: "evidence", label: "Check recent form" },
  { name: "forecast", label: "Compare teams" },
  { name: "analysis", label: "Write the analysis" },
];

export function Kickoff({ fixture, timezone }: { fixture: Fixture; timezone: string }) {
  return <span>{new Intl.DateTimeFormat("en-GB", {
    weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: timezone,
  }).format(new Date(fixture.kickoff))}</span>;
}

function Form({ matches, name }: { matches: Result[]; name: string }) {
  return (
    <div className="form-team">
      <span>{name}</span>
      <div className="form-matches">
        {matches.slice(0, 5).map((match) => {
          const result = match.goals_for > match.goals_against ? "W" : match.goals_for < match.goals_against ? "L" : "D";
          return <span key={match.id} title={`${match.goals_for}–${match.goals_against} vs ${match.opponent}`} className={`form-result form-${result}`}>{result}</span>;
        })}
        {matches.length === 0 && <small>No results</small>}
      </div>
    </div>
  );
}

type ForecastData = Pick<Run, "fixture" | "evidence"> & {
  forecast: Omit<NonNullable<Run["forecast"]>, "expected_home_goals" | "expected_away_goals"> | null;
};

export function ForecastView({ run }: { run: ForecastData }) {
  const [odds, setOdds] = useState({ home: "", draw: "", away: "" });
  const { fixture, forecast, evidence } = run;
  const outcomes = [
    { key: "home", label: "Home win", name: fixture.home.name, chance: forecast?.home ?? 0 },
    { key: "draw", label: "Draw", name: "Draw", chance: forecast?.draw ?? 0 },
    { key: "away", label: "Away win", name: fixture.away.name, chance: forecast?.away ?? 0 },
  ] as const;
  const pick = outcomes.find((item) => item.key === forecast?.most_likely);
  return (
    <div className="forecast-content">
      {forecast && <>
        <div className="forecast-heading">
          <span className="caption">Most likely result</span>
          <strong>{pick?.name}{pick?.key !== "draw" ? " win" : ""}</strong>
        </div>
        <div className="probabilities" aria-label="90-minute outcome probabilities">
          {outcomes.map((item) => (
            <div key={item.key} className={`probability ${pick?.key === item.key ? "leader" : ""}`}>
              <span>{item.label}</span><b>{(item.chance * 100).toFixed(1)}%</b>
              <div className="bar-track"><span style={{ width: `${item.chance * 100}%` }} /></div>
            </div>
          ))}
        </div>
        <span className="model-label">{forecast.model.startsWith("Touchline") ? forecast.model.replace("Touchline", "Touchline model") : forecast.model} · Regulation and stoppage time</span>
        {forecast.model.startsWith("Touchline") && <p className="model-label">
          {forecast.league_matches} competition matches · {forecast.weights?.length === 3
            ? `${forecast.training_matches} matches for training and calibration · Base mix (score / logistic / boosting) ${forecast.weights.map(w => Math.round(100*w) + "%").join(" / ")}`
            : "Team ratings only · limited training history"}{forecast.model === "Touchline v3" && ` · Draw model share of draw estimate ${Math.round((forecast.draw_weight ?? 0) * 100)}%`} · External forecasts and odds 0%
        </p>}
      </>}
      {evidence && <details>
        <summary>Team form and news</summary>
        <div className="evidence-details">
          <span className="caption">Recent form · newest first</span>
          <Form matches={evidence.home_results} name={fixture.home.name} />
          <Form matches={evidence.away_results} name={fixture.away.name} />
          <a href={fixture.source_url} target="_blank" rel="noreferrer">ESPN match source <ExternalLink size={13} /></a>
          {evidence.news.map((item) => <a key={item.url} href={item.url} target="_blank" rel="noreferrer">{item.headline} <ExternalLink size={13} /></a>)}
          {evidence.home_lineup.length > 0 && <p>{fixture.home.name} XI: {evidence.home_lineup.join(", ")}</p>}
          {evidence.away_lineup.length > 0 && <p>{fixture.away.name} XI: {evidence.away_lineup.join(", ")}</p>}
          <time dateTime={evidence.collected_at}>Captured {new Date(evidence.collected_at).toLocaleString()}</time>
        </div>
      </details>}
      {forecast && <details>
        <summary>Compare Parimatch odds</summary>
        <div className="odds-inputs">
          {outcomes.map((item) => {
            const quoted = Number(odds[item.key]);
            const difference = item.chance * quoted - 1;
            return <label key={item.key}>{item.label}
              <input type="number" min="1.01" step="0.01" inputMode="decimal" placeholder="Decimal odds" value={odds[item.key]}
                onChange={(event) => setOdds({ ...odds, [item.key]: event.currentTarget.value })} />
              {item.chance > 0 && <small>Break-even {(1 / item.chance).toFixed(2)}</small>}
              {quoted > 1 && <small>Estimated return {difference >= 0 ? "+" : ""}{(difference * 100).toFixed(1)}%</small>}
            </label>;
          })}
        </div>
      </details>}
    </div>
  );
}

export function RunProgress({ stage, complete = false }: { stage: Run["stage"]; complete?: boolean }) {
  const stageIndex = stages.findIndex((item) => item.name === stage);
  return <ol className="stages" aria-label="Analysis progress">
    {stages.map((item, index) => {
      const current = !complete && index === stageIndex;
      return <li key={item.name} className={current ? "stage-current" : ""} aria-current={current ? "step" : undefined}>
        <span>{complete || index < stageIndex ? <Check size={15} /> : current ? <Activity size={15} /> : <i />}</span>{item.label}
      </li>;
    })}
  </ol>;
}
