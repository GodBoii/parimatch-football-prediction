import { useRef } from "react";
import { ArrowRight, ChartNoAxesColumn, ChevronLeft, ChevronRight, MapPin, Trophy } from "lucide-react";
import { Crest } from "./match-ui";
import { dayLabel, kickoffTime, localDate } from "./dates";
import type { Fixture } from "./api";
import type { Snapshot } from "./snapshot";

const sides = ["home", "draw", "away"] as const;

export function Chances({ saved }: { saved: Snapshot }) {
  const { fixture, predictions } = saved;
  const { pick: favorite, probabilities: chances, model } = predictions[0];
  return (
    <div className="chances">
      <div className="stat-title">
        <ChartNoAxesColumn size={17} />
        Outcome probabilities <small>{model}</small>
      </div>
      <div className="split" aria-hidden="true">
        {sides.map((side) => (
          <i key={side} data-lead={side === favorite} style={{ flex: chances[side] }} />
        ))}
      </div>
      <div className="outcomes">
        {sides.map((side) => (
          <div key={side} data-lead={side === favorite}>
            {side === "draw" ? "Draw" : fixture[side].abbreviation}
            <b>{(chances[side] * 100).toFixed(1)}%</b>
          </div>
        ))}
      </div>
    </div>
  );
}

type Props = {
  fixture: Fixture;
  saved?: Snapshot;
  timezone: string;
  starting: boolean;
  error: string;
  onAnalyze: () => void;
  step: (offset: number) => void;
  multiple: boolean;
};

export function Spotlight({ fixture, saved, timezone, starting, error, onAnalyze, step, multiple }: Props) {
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const available = saved || (fixture.state === "scheduled" && Date.parse(fixture.kickoff) > Date.now());
  return (
    <aside className="spotlight" aria-label="Selected match">
      <div className="stands" aria-hidden="true" />
      <div className="feature-nav">
        <span>
          <Trophy size={16} />
          {fixture.competition}
        </span>
        {multiple && (
          <div>
            <button aria-label="Previous fixture" onClick={() => step(-1)}>
              <ChevronLeft size={18} />
            </button>
            <button aria-label="Next fixture" onClick={() => step(1)}>
              <ChevronRight size={18} />
            </button>
          </div>
        )}
      </div>
      <div
        className="match-art"
        key={fixture.id}
        onPointerDown={(event) => {
          if (!multiple || !event.isPrimary || event.pointerType !== "touch") return;
          swipe.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerCancel={() => {
          swipe.current = null;
        }}
        onPointerUp={(event) => {
          const start = swipe.current;
          swipe.current = null;
          if (!start || !multiple) return;
          const dx = event.clientX - start.x;
          const dy = event.clientY - start.y;
          if (Math.abs(dx) > Math.max(48, 2 * Math.abs(dy))) step(dx < 0 ? 1 : -1);
        }}
      >
        <div className="duel" aria-live="polite" aria-atomic="true">
          <div>
            <Crest team={fixture.home} large />
            <strong>{fixture.home.name}</strong>
          </div>
          <div className="match-time">
            <time dateTime={fixture.kickoff}>{kickoffTime(fixture.kickoff, timezone)}</time>
            <span>{dayLabel(localDate(new Date(fixture.kickoff)), {day:"numeric", month:"short", weekday:"short"})}</span>
          </div>
          <div>
            <Crest team={fixture.away} large />
            <strong>{fixture.away.name}</strong>
          </div>
        </div>
        <div className="venue">

          {fixture.venue && (
            <span>
              <MapPin size={14} />
              {fixture.venue}
            </span>
          )}
        </div>
      </div>
      <div className="decision">
        {saved && <Chances saved={saved} key={fixture.id} />}
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        <button className="analyze-button" disabled={!available || starting} onClick={onAnalyze}>
          {saved ? "View analysis" : starting ? "Starting analysis…" : "Analyze match"}
          <ArrowRight size={19} />
        </button>
        {!available && <p>Pre-match analysis is available before kickoff.</p>}
      </div>
    </aside>
  );
}
