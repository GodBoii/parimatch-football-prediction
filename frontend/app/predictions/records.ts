import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { snapshot } from "../snapshot";
import { evidence } from "../api";
import { z } from "zod";

const side = z.enum(["home", "draw", "away"]);
const chance = z.number().min(0).max(1);
const recent = z.array(z.object({
  date: z.string(), opponent: z.string(),
  score_for_against: z.tuple([z.number(), z.number()]),
}));
const quality = z.object({
  xg: z.number().nullable(), xga: z.number().nullable(),
  coverage: z.number(), conceded_coverage: z.number(),
  rest: z.number().nullable(), starters: z.number(),
});
const record = z.object({
  quality: z.object({home: quality, away: quality}).optional(),
  id: z.string().regex(/^\d+$/), home: z.string(), away: z.string(), competition: z.string(),
  home_logo: z.string().nullable().optional(), away_logo: z.string().nullable().optional(),
  kickoff: z.string().datetime({ offset: true }), created: z.string().datetime({ offset: true }),
  variant: z.enum(["original", "independent", "enriched", "live", "baseline", "early", "48h", "24h", "6h", "60m", "10m"]),
  model: z.enum(["gemini-decision-1", "meta/muse-ember-1.1", "meta/muse-ember-1.1:free", "nvidia/nemotron-3.5-super-vl:free", "Poisson", "Recent form", "Touchline v2", "Touchline v3"]),
  pick: side, retrospective: z.boolean(),
  probabilities: z.object({ home: chance, draw: chance, away: chance }).nullable(),
  hit: z.boolean().nullable(), score: z.string().nullable(),
  match_evidence: evidence.optional(),
  preview: z.string().nullish(),
  form: z.object({home: recent, away: recent}).optional(),
  meetings: z.number().optional(), weather: z.boolean().optional(),
});

export const methods = {
  saved: "Saved fixtures",
  original: "Original picks",
  independent: "Match form",
  enriched: "Full match review",
  live: "Legacy live picks",
  baseline: "Original baseline",
  early: "Over 48 hours",
  "48h": "24–48 hours",
  "24h": "6–24 hours",
  "6h": "1–6 hours",
  "60m": "10–60 minutes",
  "10m": "Final 10 minutes",
};
export type Method = keyof typeof methods;
export type Row = Omit<z.infer<typeof record>, "model" | "variant"> & {
  model: "Reasoning model" | "Decision model" | "Reasoning model (legacy)" | "NVIDIA" | "Touchline model (v2)" | "Touchline model" | "Recent form" | "Poisson"; variant: Method;
};
type State = {kind: "loading"} | {kind: "error"} | {kind: "ready"; rows: Row[]};

function parseRows(data: unknown): Row[] {
  return record.array().parse(data).flatMap((row): Row[] => {
    const labels = {
      "Touchline v3": "Touchline model", "Touchline v2": "Touchline model (v2)", "Recent form": "Recent form", "Poisson": "Poisson",
      "gemini-decision-1": "Decision model",
      "meta/muse-ember-1.1": "Reasoning model",
      "meta/muse-ember-1.1:free": "Reasoning model (legacy)",
      "nvidia/nemotron-3.5-super-vl:free": "NVIDIA",
    } as const;
    return [{ ...row, variant: row.variant, model: labels[row.model] }];
  });
}

// The bundled benchmark includes Decision model probabilities, but no final scores.
const savedRows = snapshot.map(({fixture, chances, picks, created}): Row => ({
  id: fixture.id, competition: fixture.competition, kickoff: fixture.kickoff, created,
  home: fixture.home.name, away: fixture.away.name,
  home_logo: fixture.home.logo, away_logo: fixture.away.logo,
  model: "Decision model", variant: "saved", pick: picks[0], probabilities: chances,
  retrospective: false, hit: null, score: null,
}));

export function reportUrl(row: Row) {
  return row.variant === "saved" ? "/analysis/saved-" + row.id : "/analysis/match-" + row.id + "?view=" + row.variant;
}

export function usePredictions(fixtureId?: string) {
  const preview = useSearchParams().get("source") === "saved" && !fixtureId;
  const [state, setState] = useState<State>({kind: "loading"});
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    const suffix = fixtureId ? "?fixture_id=" + encodeURIComponent(fixtureId) : "";
    let timer: number | undefined;
    let pending = false;
    async function load() {
      if (document.hidden || pending || timer !== undefined) return;
      pending = true;
      try {
        const response = await fetch("/football-api/predictions" + suffix, {signal: controller.signal, cache: "no-store"});
        if (!response.ok) throw new Error();
        const rows = parseRows(await response.json());
        if (!controller.signal.aborted) setState({kind: "ready", rows});
      } catch {
        if (!controller.signal.aborted) setState(previous => previous.kind === "ready" ? previous : {kind: "error"});
      } finally {
        pending = false;
        if (!controller.signal.aborted) {
          timer = window.setTimeout(() => {
            timer = undefined;
            void load();
          }, 60_000);
        }
      }
    }
    void load();
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [fixtureId, refresh, preview]);
  const current: State = preview ? {kind: "ready", rows: savedRows} : state;
  return {state: current, retry: () => { setState({kind: "loading"}); setRefresh(n => n + 1); }};
}

export function pickName(row: Row) {
  return row.pick === "draw" ? "Draw" : row[row.pick] + " win";
}
