# Touchline

Touchline is a local football match dashboard. Choose a fixture, click **Analyze match**, and review the pre-match 90-minute home, draw, and away forecast. The odds comparison accepts decimal odds you enter from Parimatch.

## Run locally

Requires Docker Desktop and Node.js 20.9 or newer. Copy `.env.example` to `.env` if needed. Local analysis is the default and works without a model API key. Add `SPORTMONKS_API_TOKEN` for fixture coach data in covered competitions. To enable the optional Agno explanation, set `TOUCHLINE_ANALYSIS_MODE=openrouter` and `OPENROUTER_API_KEY`.

From the project root:

```powershell
docker compose up --build -d
Set-Location frontend
npm.cmd ci
npm.cmd run dev
```

Open [the dashboard](http://localhost:3000). The FastAPI backend is available on [port 8001](http://localhost:8001/docs). The Compose volume stores the dashboard run history in SQLite and new Agno sessions in JSON under `/data/agno-sessions/<run-id>/`. Each run gets its own directory so concurrent matches do not write the same JSON files.

## How analysis works

1. The backend lists fixtures from ESPN's public soccer feed using the browser's local date and timezone. Competition coverage follows the feed.
2. ESPN supplies team and player records, verified starters, standings, player leaders, news, venue details, and completed matches from available schedules since 2001. Recent schedules have dedicated workers and a three-minute cache window. Evidence collection waits up to seven seconds, with four seconds for older seasons. The report lists unavailable seasons, and any previous formation links to its source match.
3. Open-Meteo supplies the kickoff-hour forecast using stadium coordinates when available or a verified city match when possible. Polymarket Gamma matches both teams and kickoff time. One CLOB request retrieves the three 90-minute moneyline midpoints, with labeled Gamma prices when a midpoint is missing.
4. Python uses a recency-weighted Poisson baseline to calculate 1X2 probabilities from recent regulation-time results and home advantage. It needs at least five results per team. The other evidence gives context for evaluating the baseline.
5. Touchline runs six fixture tools once per forecast and writes the report from verified evidence. In OpenRouter mode, Agno orders the contextual sections when there are two or more to rank. The request has an 18-second deadline and a 64-token output limit for Muse Ember. A failed or invalid ranking uses the local order. Expand **Evidence and agent activity** for source details, tool status, squad players, and paginated history. Saved runs can be reopened after a reload.

The live data feeds require internet access. Coach coverage depends on a matching fixture and the Sportmonks subscription. Starting lineups, weather, and Polymarket prices depend on fixture and provider availability.

## Prediction results

Set `TOUCHLINE_MATCH_PICKS=1`, `GEMINI_API_KEY` and `OPENROUTER_API_KEY` in the backend environment. Recreate the backend to apply changes. **Analyze match** requests a regulation pick from Google Decision 1 and Muse Ember 1.1 for scheduled fixtures with enough history. Each model receives the same factual brief. Software forecasts, Polymarket prices and bookmaker lines are excluded. Missing sources remain unavailable. The first valid prediction per fixture and model is retained. An unavailable provider can be retried by opening a new analysis before kickoff.

Open **Prediction results** at `/predictions`. The frontend reads `GET /predictions` via its existing `/football-api` proxy. Set `TOUCHLINE_BACKEND_URL` before building or starting Next.js when using a remote backend. The API supports `fixture_id` and omits private evidence. Settlement runs every 30 minutes and accepts matching ESPN fixtures with completed regulation scores. Changed schedules and unverified results remain unscored.

The original brief included Poisson estimates. The independent experiment removes those estimates and market data. The enriched experiment adds observations from archived team histories, table records, player leaders and news. Both experiments also change the prompt and ask Muse for probabilities. Replays made after kickoff appear separately because a model may already know the result. The Poisson row is a separate statistical comparison.

### Reproduce the benchmark

From the repository root with the backend dependencies and python-dotenv installed, run `python backend/replay.py` to resume missing responses in `output/experiments`. This uses provider quota. Run `python backend/export_predictions.py` to validate the fixtures and generate `output/import.json`. Both commands require private pre-match snapshots under `data/*/sessions/<fixture-id>/`. Keep the export private. Pipe the JSON file as UTF-8 to `docker compose exec -T backend python -m touchline.benchmarks` in the deployment directory. Repeated imports preserve existing predictions.

The optional `TOUCHLINE_ANALYSIS_MODE=compare` ranks report sections separately from predicting outcomes. The percentages in that section refer to section ordering.
