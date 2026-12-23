"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDownRight,
  ChevronRight,
  ChevronDown,
  CircleAlert,
  Globe2,
  ListFilter,
  Search,
  Trophy,
} from "lucide-react";
import { MatchPoster } from "./match-poster";
import { Striker } from "./striker";
import { analysisUrl, api, type Fixture, type Run } from "./api";
import { Spotlight } from "./spotlight";
import { snapshot } from "./snapshot";
import { FixtureDate } from "./fixture-date";
import { dayLabel, kickoffTime, localDate } from "./dates";
import { MatchTeams, Status } from "./match-ui";

const savedPick = new Map(snapshot.map(({fixture, predictions}) => {
  const { pick } = predictions[0];
  return [fixture.id, pick === "draw" ? "Draw" : pick + " win"];
}));

const AnalysisMatches = dynamic(() => import("./analysis/matches").then(m => m.AnalysisMatches), {
  loading: () => <p className="list-state" role="status">Loading matches…</p>,
});

type Load<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; message: string };
const runStatus = {
  queued: "Queued",
  running: "Running",
  completed: "Complete",
  insufficient: "Insufficient evidence",
  failed: "Failed",
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please retry.";
}

export function Dashboard() {
  const params = useSearchParams();
  const preview = params.get("source") === "saved";

  const [savedDay, setSavedDay] = useState("");
  const router = useRouter();
  const current = params.get("tab");
  const tab = current === "analysis" || current === "history" ? current : "fixtures";
  const [clock, setClock] = useState<{ day: string; today: string; timezone: string } | null>(null);
  const [liveFeed, setFeed] = useState<Load<Fixture[]>>({ status: "loading" });
  const [history, setHistory] = useState<Load<Run[]>>({ status: "loading" });
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState("");
  const [competition, setCompetition] = useState("");
  const [selected, setSelected] = useState<Fixture | null>(null);
  const [starting, setStarting] = useState(false);
  const [runError, setRunError] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const selectionVersion = useRef(0);

  useEffect(() => {
    const today = localDate();
    setClock({ day: today, today, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    const stored = new URL(window.location.href).searchParams.get("run");
    if (stored && /^[0-9a-f-]{36}$/i.test(stored)) router.replace(analysisUrl(stored));
  }, [router]);

  useEffect(() => {
    if (!clock || preview || tab !== "fixtures") return;
    const controller = new AbortController();
    api
      .matches(clock.day, clock.timezone, controller.signal)
      .then(({ fixtures }) => setFeed({ status: "ready", data: fixtures }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setFeed({ status: "error", message: errorMessage(error) });
      });
    return () => controller.abort();
  }, [clock, reload, preview, tab]);

  useEffect(() => {
    if (preview || tab !== "history") return;
    const controller = new AbortController();
    api
      .history(controller.signal)
      .then((data) => setHistory({ status: "ready", data }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setHistory({ status: "error", message: errorMessage(error) });
      });
    return () => controller.abort();
  }, [tab, reload, preview]);

  const dated = useMemo(() => preview
    ? snapshot.map(({ fixture }) => ({ fixture, day: localDate(new Date(fixture.kickoff)) }))
    : [], [preview]);
  const feed: Load<Fixture[]> =
    preview && clock
      ? {
          status: "ready",
          data: dated.filter(({ day }) => !savedDay || day === savedDay).map((item) => item.fixture),
        }
      : liveFeed;
  const fixtures = feed.status === "ready" ? feed.data : [];
  const groups = new Map<string, Fixture[]>();
  const availableCompetitions = new Map(fixtures.map((fixture) => [fixture.competition_key, fixture.competition]));
  const search = query.trim().toLowerCase();
  for (const fixture of fixtures) {
    if (competition && fixture.competition_key !== competition) continue;
    if (search && !`${fixture.home.name} ${fixture.away.name} ${fixture.competition}`.toLowerCase().includes(search)) continue;
    const group = groups.get(fixture.competition_key);
    if (group) group.push(fixture);
    else groups.set(fixture.competition_key, [fixture]);
  }
  const visible = [...groups.values()].flat();
  const displayed = visible.length;
  const active =
    visible.find((f) => f.id === selected?.id) ??
    (preview
      ? visible.find((f) => f.id === "401915360")
      : visible.find((f) => f.state === "scheduled" && Date.parse(f.kickoff) > Date.now())) ??
    visible[0];
  const saved = preview ? snapshot.find((entry) => entry.fixture.id === active?.id) : undefined;
  useEffect(() => {
    selectionVersion.current++;
    setStarting(false);
    setRunError("");
  }, [active?.id]);

  const timezone = clock?.timezone ?? "UTC";
  const localZone = new Intl.DateTimeFormat("en", { timeZone: timezone, timeZoneName: "short" })
    .formatToParts()
    .find((part) => part.type === "timeZoneName")?.value;

  function changeDay(day: string) {
    if (!clock || !day || day === clock.day) return;
    setFeed({ status: "loading" });
    setCompetition("");
    setClock({ ...clock, day });
  }

  function showPanel() {
    if (window.matchMedia("(max-width: 900px)").matches) {
      window.requestAnimationFrame(() => {
        panel.current?.focus({ preventScroll: true });
        panel.current?.scrollIntoView({ block: "start" });
      });
    }
  }

  function selectFixture(fixture: Fixture, scroll = true) {
    if (fixture.id !== selected?.id) {
      selectionVersion.current++;
      setStarting(false);
      setSelected(fixture);
      setRunError("");
    }
    if (scroll) showPanel();
  }

  async function startAnalysis() {
    if (!active || starting) return;
    if (preview) {
      router.push(analysisUrl("saved-" + active.id));
      return;
    }
    const version = selectionVersion.current;
    setStarting(true);
    setRunError("");
    try {
      const result = await api.analyze(active.id);
      if (version !== selectionVersion.current) return;
      router.push(analysisUrl(result.id));
    } catch (error: unknown) {
      if (version === selectionVersion.current) {
        setRunError(errorMessage(error));
        setStarting(false);
      }
    }
  }

  function retry() {
    if (tab === "fixtures") setFeed({ status: "loading" });
    else setHistory({ status: "loading" });
    setReload((value) => value + 1);
  }

  const records = tab !== "history" ? [] : preview
    ? snapshot
        .map(({ fixture, created }) => ({
          id: "saved-" + fixture.id,
          fixture,
          created_at: created,
          status: "completed" as const,
        }))
        .reverse()
    : history.status === "ready"
      ? history.data
      : [];

  return (
    <main className="shell main-content" id="main-content" tabIndex={-1}>
      {tab === "fixtures" ? (
        <MatchPoster title="Match centre" />
      ) : (
        <header className={"page-heading " + tab}>
          <h1>{tab === "history" ? "Run history" : "Analysis"}</h1>
          <Striker />
        </header>
      )}
      <div className="toolbar">
        <div className="source">
          <span className="timezone">
            <Globe2 size={15} />
            {localZone}
          </span>
          <label>
            <select
              aria-label="Fixture source"
              value={preview ? "saved" : "live"}
              onChange={(e) => {
                const url = new URL(window.location.href);
                if (e.target.value === "saved") url.searchParams.set("source", "saved");
                else url.searchParams.delete("source");
                window.location.assign(url);
              }}
            >
              <option value="saved">Saved fixtures</option>
              <option value="live">Live workspace</option>
            </select>
            <ChevronDown size={15} />
          </label>
        </div>
        {tab === "fixtures" && (
          <>
            {preview ? (
              <div className="dates" role="group" aria-label="Fixture dates">
                {["", ...new Set(dated.map((item) => item.day))].map((day) => (
                  <button key={day} aria-pressed={savedDay === day} onClick={() => setSavedDay(day)}>
                    {day ? dayLabel(day, { day: "numeric", month: "short" }) : "All dates"}
                  </button>
                ))}
              </div>
            ) : (
              <FixtureDate clock={clock} changeDay={changeDay} />
            )}
            <div className="filters">
              <label className="search">
                <Search size={17} />
                <input
                  type="search"
                  aria-label="Search fixtures"
                  placeholder="Find a team or league"
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                />
              </label>
              <label className="competition-filter">
                <ListFilter size={17} />
                <select
                  aria-label="Filter by competition"
                  value={competition}
                  onChange={(event) => setCompetition(event.currentTarget.value)}
                >
                  <option value="">All competitions</option>
                  {[...availableCompetitions]
                    .sort((left, right) => left[1].localeCompare(right[1]))
                    .map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                </select>
                <ChevronDown size={15} />
              </label>
            </div>
          </>
        )}
      </div>
      {tab === "fixtures" && (
        <div className="dashboard-grid">
          <section className="board" aria-label="Fixtures">
            {feed.status === "loading" && (
              <div className="list-state fixture-loading" role="status">
                <span>Loading fixtures…</span>
                <span aria-hidden="true" />
                <span aria-hidden="true" />
              </div>
            )}
            {feed.status === "error" && (
              <div className="list-state" role="alert">
                <CircleAlert size={18} />
                <p>{feed.message}</p>
                <button className="small-button" onClick={retry}>
                  Retry
                </button>
                <a className="small-button" href="/?source=saved">
                  Open saved fixtures
                </a>
              </div>
            )}
            {feed.status === "ready" && displayed === 0 && (
              <p className="list-state">
                {fixtures.length
                  ? "No matches fit your search."
                  : "No football fixtures were found for this date."}
              </p>
            )}
            <div className="fixture-groups">
              {[...groups].map(([key, matches]) => (
                <section className="competition-group" key={key}>
                  <h2>
                    <Trophy size={15} />
                    {matches[0].competition}
                    <small>
                      {matches.length} {matches.length === 1 ? "fixture" : "fixtures"}
                    </small>
                  </h2>
                  {matches.map((fixture) => (
                    <button
                      className="fixture-row"
                      ref={active?.id === fixture.id ? selectedRow : null}
                      aria-pressed={active?.id === fixture.id}
                      key={fixture.id}
                      onClick={() => selectFixture(fixture)}
                    >
                      <time dateTime={fixture.kickoff}>
                        {kickoffTime(fixture.kickoff, timezone)}
                        {preview && (
                          <small>
                            {dayLabel(localDate(new Date(fixture.kickoff)), { day: "numeric", month: "short" })}
                          </small>
                        )}
                      </time>
                      <MatchTeams fixture={fixture} />
                      {preview ? (
                        <span className="pick">
                          {savedPick.get(fixture.id)}
                        </span>
                      ) : (
                        <Status state={fixture.state} />
                      )}
                      <ChevronRight className="row-link" size={18} aria-hidden="true" />
                    </button>
                  ))}
                </section>
              ))}
            </div>
          </section>
          {active && (
            <div className="panel-column" ref={panel} tabIndex={-1}>
              <Spotlight
                fixture={active}
                saved={saved}
                timezone={timezone}
                starting={starting}
                error={runError}
                multiple={displayed > 1}
                onAnalyze={() => void startAnalysis()}
                step={(offset) =>
                  selectFixture(visible[(visible.indexOf(active) + offset + displayed) % displayed], false)
                }
              />
              <button
                className="return-to-list"
                onClick={() => {
                  selectedRow.current?.focus({ preventScroll: true });
                  selectedRow.current?.scrollIntoView({ block: "center" });
                }}
              >
                Back to fixtures <ArrowDownRight size={16} />
              </button>
            </div>
          )}
        </div>
      )}
      {tab === "analysis" && <AnalysisMatches />}
      {tab === "history" && (
        <section className="fixtures-section history-board" aria-labelledby="history-title">
          <div className="section-title">
            <h2 id="history-title">Recent analyses</h2>
          </div>
          {!preview && history.status === "loading" && (
            <p className="list-state" role="status">
              Loading saved analyses…
            </p>
          )}
          {!preview && history.status === "error" && (
            <div className="list-state" role="alert">
              <p>{history.message}</p>
              <button className="small-button" onClick={retry}>
                Retry
              </button>
            </div>
          )}
          {(preview || history.status === "ready") &&
            (records.length ? (
              <div className="history-list">
                {records.map((result) => (
                  <Link prefetch={false} className="history-row" key={result.id} href={analysisUrl(result.id)}>
                    <MatchTeams fixture={result.fixture} />
                    <span>{runStatus[result.status]}</span>
                    <time dateTime={result.created_at}>{new Date(result.created_at).toLocaleDateString()}</time>
                    <ArrowDownRight size={16} />
                  </Link>
                ))}
              </div>
            ) : (
              <p className="list-state">
                No analyses yet.{" "}
                <Link className="small-button" href="/">
                  Choose a match
                </Link>
              </p>
            ))}
        </section>
      )}
    </main>
  );
}
