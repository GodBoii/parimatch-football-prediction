"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowDownRight, CalendarDays, ChevronLeft, ChevronRight, ChevronDown, CircleAlert, Globe2, ListFilter, Search, Trophy } from "lucide-react";
import { analysisUrl, api, type Fixture, type Run } from "./api";
import { Spotlight } from "./spotlight";
import { AnalysisMatches } from "./analysis/matches";
import { snapshot } from "./snapshot";
import { addDays, dayLabel, kickoffTime, localDate } from "./dates";
import { MatchTeams, Status } from "./match-ui";
import { WorkspaceTabs, type WorkspaceView } from "./workspace-tabs";

type Load<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; message: string };
const runStatus = { queued: "Queued", running: "Running", completed: "Complete", insufficient: "Insufficient evidence", failed: "Failed" };

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please retry.";
}

export function Dashboard() {
  const params = useSearchParams();
  const preview = params.get("source") === "saved";
  const home = preview ? "/?source=saved" : "/";
  const [savedDay, setSavedDay] = useState("");
  const router = useRouter();
  const current = params.get("tab");
  const tab: WorkspaceView = current === "analysis" || current === "history" ? current : "fixtures";
  function setTab(view: WorkspaceView) {
    const url = new URL(window.location.href);
    if (view === "fixtures") url.searchParams.delete("tab");
    else url.searchParams.set("tab", view);
    window.history.replaceState(null, "", url);
  }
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
    api.matches(clock.day, clock.timezone, controller.signal)
      .then(({ fixtures }) => setFeed({ status: "ready", data: fixtures }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setFeed({ status: "error", message: errorMessage(error) });
      });
    return () => controller.abort();
  }, [clock, reload, preview, tab]);

  useEffect(() => {
    if (preview || tab !== "history") return;
    const controller = new AbortController();
    api.history(controller.signal)
      .then((data) => setHistory({ status: "ready", data }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setHistory({ status: "error", message: errorMessage(error) });
      });
    return () => controller.abort();
  }, [tab, reload, preview]);

  const dated = snapshot.map(({fixture}) => ({fixture, day: localDate(new Date(fixture.kickoff))}));
  const feed: Load<Fixture[]> = preview && clock
    ? {status: "ready", data: dated.filter(({day}) => !savedDay || day === savedDay).map(item => item.fixture)}
    : liveFeed;
  const fixtures = feed.status === "ready" ? feed.data : [];
  const groups = new Map<string, Fixture[]>();
  const availableCompetitions = new Map(fixtures.map((fixture) => [fixture.competition_key, fixture.competition]));
  for (const fixture of fixtures) {
    const searchable = `${fixture.home.name} ${fixture.away.name} ${fixture.competition}`.toLowerCase();
    if ((competition && fixture.competition_key !== competition) || !searchable.includes(query.trim().toLowerCase())) continue;
    const group = groups.get(fixture.competition_key);
    if (group) group.push(fixture);
    else groups.set(fixture.competition_key, [fixture]);
  }
  const visible = [...groups.values()].flat();
  const displayed = visible.length;
  const active = visible.find(f => f.id === selected?.id)
    ?? (preview ? visible.find(f => f.id === "401915360") : visible.find(f => f.state === "scheduled" && Date.parse(f.kickoff) > Date.now()))
    ?? visible[0];
  const saved = preview ? snapshot.find(entry => entry.fixture.id === active?.id) : undefined;
  useEffect(() => {
    selectionVersion.current++;
    setStarting(false);
    setRunError("");
  }, [active?.id]);

  const timezone = clock?.timezone ?? "UTC";
  const localZone = new Intl.DateTimeFormat("en", { timeZone: timezone, timeZoneName: "short" })
    .formatToParts().find((part) => part.type === "timeZoneName")?.value;
  const isToday = clock?.day === clock?.today;

  function changeDay(day: string) {
    if (!clock || !day || day === clock.day) return;
    setFeed({ status: "loading" });
    setCompetition("");
    setClock({ ...clock, day });
  }

  function showPanel() {
    if (window.matchMedia("(max-width: 900px)").matches) {
      window.requestAnimationFrame(() => panel.current?.scrollIntoView({ block: "start" }));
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

  const records = preview
    ? snapshot.map(({fixture, created}) => ({id: "saved-" + fixture.id, fixture, created_at: created, status: "completed" as const})).reverse()
    : history.status === "ready" ? history.data : [];

  return (
    <>
      <header className="topbar">
        <div className="shell topbar-inner">
          <a href={home} className="wordmark" aria-label="Touchline home">
            <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
            <span>Touchline<span className="wordmark-dot">.</span></span>
          </a>
          <WorkspaceTabs view={tab} onChange={setTab} />
          <span className="timezone"><Globe2 size={15}/>{localZone}</span>
        </div>
      </header>
      <main className="shell main-content" id="main-content" tabIndex={-1}>
        <header className="page-heading">
          <h1>{tab === "history" ? "Run history" : tab === "analysis" ? "Analysis" : "Match centre"}</h1>
          <div className="source">
            <Link className="small-button" href="/predictions">Prediction results</Link>
            {tab !== "analysis" && <label>
              <select aria-label="Fixture source" value={preview ? "saved" : "live"}
                onChange={e => window.location.assign(e.target.value === "saved" ? "/?source=saved" : "/")}>
                <option value="saved">Saved fixtures</option>
                <option value="live">Live workspace</option>
              </select><ChevronDown size={15}/>
            </label>}
          </div>
        </header>
        <div id="workspace-fixtures" role="tabpanel" aria-labelledby="workspace-tab-fixtures" tabIndex={0} hidden={tab !== "fixtures"}>
          {tab === "fixtures" && <>
            <div className="toolbar">
              {preview ? <div className="dates" role="group" aria-label="Fixture dates">
                {["", ...new Set(dated.map(item => item.day))].map(day =>
                  <button key={day} aria-pressed={savedDay === day} onClick={() => setSavedDay(day)}>
                    {day ? dayLabel(day, {day:"numeric",month:"short"}) : "All dates"}
                  </button>)}
              </div> : <section className="date-selector" aria-label="Fixture date">
                <button type="button" className="icon-button" aria-label="Previous day" disabled={!clock} onClick={() => clock && changeDay(addDays(clock.day, -1))}><ChevronLeft size={19} /></button>
                <div className="date-display">
                  <span className="calendar-tile"><CalendarDays size={20} /></span>
                  <div>
                    <strong>{clock ? <time dateTime={clock.day}>
                      <span className="date-long">{dayLabel(clock.day, { day: "numeric", month: "long", year: "numeric" })}</span>
                      <span className="date-short">{dayLabel(clock.day, { day: "numeric", month: "short", year: "numeric" })}</span>
                    </time> : "Match date"}</strong>
                    <span>{clock && `${isToday ? "Today · " : ""}${dayLabel(clock.day, { weekday: "long" })}`}</span>
                  </div>
                </div>
                <div className="date-controls">
                  {clock && !isToday && <button className="today-button" onClick={() => changeDay(clock.today)}>Today</button>}
                  <label className="calendar-input"><CalendarDays size={16} /><input type="date" aria-label="Choose date" min="1900-01-01" max="2100-12-31" value={clock?.day ?? ""} onChange={(event) => changeDay(event.currentTarget.value)} /></label>
                  <button type="button" className="icon-button" aria-label="Next day" disabled={!clock} onClick={() => clock && changeDay(addDays(clock.day, 1))}><ChevronRight size={19} /></button>
                </div>
              </section>}
              <div className="filters">
                  <label className="search"><Search size={17} /><input type="search" aria-label="Search fixtures" placeholder="Search teams or leagues" value={query} onChange={(event) => setQuery(event.currentTarget.value)} /></label>
                  <label className="competition-filter"><ListFilter size={17} />
                    <select aria-label="Filter by competition" value={competition} onChange={(event) => setCompetition(event.currentTarget.value)}>
                      <option value="">All competitions</option>
                      {[...availableCompetitions].sort((left, right) => left[1].localeCompare(right[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select>
                    <ChevronDown size={15} />
                  </label>
                </div>
            </div>
            <div className="dashboard-grid">
              <section className="board" aria-label="Fixtures">
                {feed.status === "loading" && <div className="list-state fixture-loading" role="status">
                  <span className="t-shimmer" data-text="Loading fixtures…">Loading fixtures…</span><span aria-hidden="true" /><span aria-hidden="true" />
                </div>}
                {feed.status === "error" && <div className="list-state" role="alert"><CircleAlert size={18} /><p>{feed.message}</p><button className="small-button" onClick={retry}>Retry</button><a className="small-button" href="/?source=saved">Open saved fixtures</a></div>}
                {feed.status === "ready" && displayed === 0 && <p className="list-state">{fixtures.length ? "No matches fit your search." : "No football fixtures were found for this date."}</p>}
                <div className="fixture-groups">
                  {[...groups].map(([key, matches]) => (
                    <section className="competition-group" key={key}>
                      <h3><Trophy size={15} />{matches[0].competition}<small>{matches.length} {matches.length === 1 ? "fixture" : "fixtures"}</small></h3>
                      {matches.map((fixture) => (
                        <button className="fixture-row" aria-pressed={active?.id === fixture.id} key={fixture.id} onClick={() => selectFixture(fixture)}>
                          <time dateTime={fixture.kickoff}>{kickoffTime(fixture.kickoff, timezone)}{preview && <small>{dayLabel(localDate(new Date(fixture.kickoff)), {day:"numeric",month:"short"})}</small>}</time>
                          <MatchTeams fixture={fixture} />
                          {preview ? <span className="pick">{snapshot.find(entry => entry.fixture.id === fixture.id)?.picks[0]} win</span> : <Status state={fixture.state} />}
                          <ChevronRight className="row-link" size={18} aria-hidden="true" />
                        </button>
                      ))}
                    </section>
                  ))}
                </div>
              </section>
              {active && <div className="panel-column" ref={panel}>
                <Spotlight fixture={active} saved={saved} timezone={timezone} starting={starting} error={runError}
                  multiple={displayed > 1} onAnalyze={() => void startAnalysis()}
                  step={offset => selectFixture(visible[(visible.indexOf(active) + offset + displayed) % displayed], false)} />
              </div>}
            </div>
          </>}
        </div>
        <div id="workspace-analysis" role="tabpanel" aria-labelledby="workspace-tab-analysis" tabIndex={0} hidden={tab !== "analysis"}>
          {tab === "analysis" && <AnalysisMatches />}
        </div>
        <div id="workspace-history" role="tabpanel" aria-labelledby="workspace-tab-history" tabIndex={0} hidden={tab !== "history"}>
            {tab === "history" && <section className="fixtures-section history-board" aria-labelledby="history-title">
              <div className="section-title"><h2 id="history-title">Recent analyses</h2></div>
              {!preview && history.status === "loading" && <p className="list-state" role="status">Loading saved analyses…</p>}
              {!preview && history.status === "error" && <div className="list-state" role="alert"><p>{history.message}</p><button className="small-button" onClick={retry}>Retry</button></div>}
              {(preview || history.status === "ready") && (records.length ? <div className="history-list">
                {records.map((result) => <Link className="history-row" key={result.id} href={analysisUrl(result.id)}>
                  <MatchTeams fixture={result.fixture} />
                  <span>{runStatus[result.status]}</span><time dateTime={result.created_at}>{new Date(result.created_at).toLocaleDateString()}</time>
                  <ArrowDownRight size={16} />
                </Link>)}
              </div> : <p className="list-state">Your analyzed fixtures will appear here.</p>)}
            </section>}
            </div>
      </main>
    </>
  );
}
