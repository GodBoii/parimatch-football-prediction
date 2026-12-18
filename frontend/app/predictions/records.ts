import { useEffect, useState } from "react";
import { evidence } from "../api";
import { z } from "zod";

const side = z.enum(["home", "draw", "away"]);
const chance = z.number().min(0).max(1);
const recent = z.array(z.object({
  date: z.string(), opponent: z.string(),
  score_for_against: z.tuple([z.number(), z.number()]),
}));
const record = z.object({
  id: z.string().regex(/^\d+$/), home: z.string(), away: z.string(), competition: z.string(),
  home_logo: z.string().nullable().optional(), away_logo: z.string().nullable().optional(),
  kickoff: z.string().datetime({ offset: true }), created: z.string().datetime({ offset: true }),
  variant: z.enum(["original", "independent", "enriched", "live", "baseline"]),
  model: z.enum(["gemini-decision-1", "meta/muse-ember-1.1", "meta/muse-ember-1.1:free", "nvidia/nemotron-3.5-super-vl:free", "Poisson"]),
  pick: side, retrospective: z.boolean(),
  probabilities: z.object({ home: chance, draw: chance, away: chance }).nullable(),
  hit: z.boolean().nullable(), score: z.string().nullable(),
  match_evidence: evidence.optional(),
  preview: z.string().nullish(),
  form: z.object({home: recent, away: recent}).optional(),
  meetings: z.number().optional(), weather: z.boolean().optional(),
});

export const methods = {
  original: "Original picks",
  independent: "Match form",
  enriched: "Full match review",
  live: "Latest picks",
};
export type Method = keyof typeof methods;
export type Row = Omit<z.infer<typeof record>, "model" | "variant"> & {
  model: "Model 1" | "Model 2" | "Model 1 (legacy)" | "Model 1 (NVIDIA)"; variant: Method;
};
type State = {kind: "loading"} | {kind: "error"} | {kind: "ready"; rows: Row[]};

function parseRows(data: unknown): Row[] {
  return record.array().parse(data).flatMap((row): Row[] => {
    if (row.model === "Poisson" || row.variant === "baseline") return [];
    const labels = {
      "gemini-decision-1": "Model 2",
      "meta/muse-ember-1.1": "Model 1",
      "meta/muse-ember-1.1:free": "Model 1 (legacy)",
      "nvidia/nemotron-3.5-super-vl:free": "Model 1 (NVIDIA)",
    } as const;
    return [{ ...row, variant: row.variant, model: labels[row.model] }];
  });
}

export function usePredictions(fixtureId?: string) {
  const [state, setState] = useState<State>({kind: "loading"});
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const suffix = fixtureId ? "?fixture_id=" + encodeURIComponent(fixtureId) : "";
    async function load() {
      try {
        const response = await fetch("/football-api/predictions" + suffix, {signal: controller.signal, cache: "no-store"});
        if (!response.ok) throw new Error();
        const rows = parseRows(await response.json());
        if (!controller.signal.aborted) setState({kind: "ready", rows});
      } catch {
        if (!controller.signal.aborted) setState(previous => previous.kind === "ready" ? previous : {kind: "error"});
      }
    }
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 60000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [fixtureId, refresh]);
  return {state, retry: () => { setState({kind: "loading"}); setRefresh(n => n + 1); }};
}

export function pickName(row: Row) {
  return row.pick === "draw" ? "Draw" : row[row.pick] + " win";
}
