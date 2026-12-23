import { z } from "zod";

const team = z.object({
  id: z.string(),
  name: z.string(),
  abbreviation: z.string(),
  logo: z.string().url().nullable(),
});

const fixture = z.object({
  id: z.string(),
  home: team,
  away: team,
  competition: z.string(),
  competition_key: z.string(),
  kickoff: z.string().datetime({ offset: true }),
  state: z.enum(["scheduled", "live", "finished", "unavailable"]),
  venue: z.string().nullable(),
  source_url: z.string().url(),
});

const result = z.object({
  id: z.string(),
  kickoff: z.string(),
  opponent: z.string(),
  competition: z.string(),
  goals_for: z.number(),
  goals_against: z.number(),
  venue_side: z.enum(["home", "away", "neutral"]).nullish(),
  finish: z.enum(["regulation", "extra time", "penalties"]).default("regulation"),
});

const history = z.object({
  matches: z.array(result),
  first_requested_season: z.number(),
  seasons_with_results: z.array(z.number()),
  unavailable_seasons: z.array(z.number()),
  rest_days: z.number().nullable(),
});

const teamContext = z.object({
  players: z.array(z.object({
    id: z.string(),
    name: z.string(),
    position: z.string().nullable(),
    shirt: z.string().nullable(),
    age: z.number().nullable(),
    profile_url: z.url().nullable(),
    nationality: z.string().nullish(),
    role: z.enum(["starter", "substitute"]).nullish(),
    previous_start: z.boolean().nullish(),
    match_position: z.string().nullish(),
    season_stats: z.record(z.string(), z.number()).default({}),

  })),
  roster_url: z.url().nullable(),
  coach: z.string().nullable(),
  coach_profile: z.record(z.string(), z.string()).default({}),
  previous_opponent: z.string().nullish(),
  availability: z.array(z.object({
    player: z.string(), player_id: z.string().nullish(), status: z.string(),
    detail: z.string().nullish(), source: z.string(), reported_at: z.iso.datetime({ offset: true }).nullish(),
  })).default([]),
  coach_source: z.string().nullable(),
  formation: z.string().nullable(),
  previous_formation: z.string().nullable(),
  previous_formation_match: z.url().nullable(),
  standings: z.record(z.string(), z.number()),
  leaders: z.record(z.string(), z.array(z.string())),
});

const marketOutcome = z.object({
  price: z.number().min(0).max(1),
  source: z.enum(["CLOB midpoint", "Gamma indicative price"]),
  liquidity_usd: z.number().nullable(),
  volume_usd: z.number().nullable(),
  spread: z.number().nullable(),
});

const conditions = z.object({
  forecast_hour: z.iso.datetime({ offset: true }),
  temperature_c: z.number(),
  feels_like_c: z.number().nullish(),
  humidity_pct: z.number().nullish(),
  cloud_cover_pct: z.number().nullish(),
  wind_direction_deg: z.number().nullish(),
  visibility_km: z.number().nullish(),
  precipitation_probability: z.number().nullable(),
  precipitation_mm: z.number().nullable(),
  wind_kmh: z.number().nullable(),
  wind_gusts_kmh: z.number().nullable(),
});

export const evidence = z.object({
  fixture: z.object({ neutral: z.boolean() }).optional(),
  collected_at: z.string(),
  home_results: z.array(result),
  away_results: z.array(result),
  home_lineup: z.array(z.string()),
  away_lineup: z.array(z.string()),
  news: z.array(z.object({ headline: z.string(), url: z.string().url(), published: z.string() })),
  missing: z.array(z.string()),
  home_history: history.nullish(),
  away_history: history.nullish(),
  home_context: teamContext.optional(),
  away_context: teamContext.optional(),
  venue_context: z.object({
    name: z.string().nullable(),
    city: z.string().nullable(),
    region: z.string().nullable(),
    country: z.string().nullable(),
    capacity: z.number().nullable(),
    surface: z.string().nullable(),
    officials: z.array(z.string()),
  }).nullish(),
  weather: conditions.extend({
    location: z.string(),
    precision: z.enum(["stadium", "city"]),
    latitude: z.number().optional(),
    longitude: z.number().optional(),
    elevation_m: z.number().nullish(),
    local_kickoff: z.string().nullish(),
    following_hours: z.array(conditions).default([]),
  }).nullish(),
  polymarket: z.object({
    url: z.url(),
    captured_at: z.string(),
    home: marketOutcome,
    draw: marketOutcome,
    away: marketOutcome,
  }).nullish(),
});

const forecast = z.object({
  model: z.string(),
  home: z.number().min(0).max(1),
  draw: z.number().min(0).max(1),
  away: z.number().min(0).max(1),
  most_likely: z.enum(["home", "draw", "away"]),
  expected_home_goals: z.number(),
  expected_away_goals: z.number(),
  draw_weight: z.number().min(0).max(1).optional(),
  training_matches: z.number().optional(),
  league_matches: z.number().optional(),
  weights: z.array(z.number()).optional(),
});

const modelUsage = z.object({
  input_tokens: z.number(),
  completion_tokens: z.number(),
  reasoning_tokens: z.number().nullable(),
});

const contextRanking = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ranked"),
    model: z.string(),
    latency_ms: z.number().int().nonnegative(),
    order: z.array(z.number().int().positive()).min(2),
    usage: modelUsage.nullable(),
    probabilities: z.record(z.string(), z.number().min(0).max(1)).nullable(),
  }),
  z.object({
    status: z.literal("unavailable"),
    model: z.string(),
    reason: z.enum(["missing_key", "insufficient_context", "timeout", "invalid_response", "provider_error"]),
    latency_ms: z.number().int().nonnegative().nullable(),
  }),
]);

const modelComparison = z.object({ gemini: contextRanking, openrouter: contextRanking });

const baseRun = z.object({
  id: z.uuid(),
  fixture,
  created_at: z.string(),
  stage: z.enum(["fixture", "evidence", "forecast", "analysis"]),
  analysis: z.string().default(""),
  forecast: forecast.nullable().default(null),
  evidence: evidence.nullable().default(null),
  tools: z.array(z.object({
    id: z.string(),
    name: z.enum(["get_forecast", "get_recent_results", "get_squad_context", "get_team_history", "get_venue_weather", "get_polymarket_context"]),
    status: z.enum(["running", "completed", "failed"]),
  })).default([]),
  usage: modelUsage.nullable().default(null),
});

const activeRun = baseRun.extend({ status: z.enum(["queued", "running"]) });
const finishedRun = baseRun.extend({
  status: z.enum(["completed", "insufficient", "failed"]),
  report: z.object({ summary: z.string(), drivers: z.array(z.string()), uncertainties: z.array(z.string()) }).nullable(),
  report_status: z.enum(["agno", "local", "fallback", "unavailable"]).nullable(),
  message: z.string().nullable(),
  comparison: modelComparison.nullable().default(null),
});

const run = z.discriminatedUnion("status", [activeRun, finishedRun]);
const apiError = z.object({ detail: z.string() });

export type Fixture = z.infer<typeof fixture>;
export type Team = z.infer<typeof team>;
export type Run = z.infer<typeof run>;
export type Result = z.infer<typeof result>;
export type Evidence = z.infer<typeof evidence>;
export type ModelComparison = z.infer<typeof modelComparison>;
export function isActive(run: Run) {
  return run.status === "queued" || run.status === "running";
}

export function parseRun(payload: unknown): Run {
  return run.parse(payload);
}

export function analysisUrl(runId: string) {
  return `/analysis/${encodeURIComponent(runId)}`;
}

async function request<T>(path: string, schema: z.ZodType<T>, options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/football-api${path}`, { cache: "no-store", ...options });
  } catch (error) {
    if (options?.signal?.aborted) throw error;
    throw new Error("Couldn’t connect. Please try again.");
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = apiError.safeParse(payload);
    throw new Error(parsed.success && response.status === 409 ? "This match is no longer available for analysis." : "Couldn’t load the match. Please try again.");
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new Error("Match details are unavailable. Please try again.");
  return parsed.data;
}

export const api = {
  matches(day: string, timezone: string, signal: AbortSignal) {
    const query = new URLSearchParams({ day, timezone });
    return request(`/matches?${query}`, z.object({ fixtures: z.array(fixture) }), { signal });
  },
  history(signal?: AbortSignal) {
    return request("/runs?include_evidence=false", z.array(run), { signal });
  },
  run(id: string, signal?: AbortSignal) {
    return request(`/runs/${encodeURIComponent(id)}`, run, { signal });
  },
  streamUrl(id: string) {
    return `/football-api/runs/${encodeURIComponent(id)}/stream`;
  },
  analyze(fixtureId: string) {
    return request("/runs", activeRun, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fixture_id: fixtureId }),
    });
  },
};
