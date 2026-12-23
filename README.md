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
3. Open-Meteo supplies the kickoff-hour forecast using stadium coordinates when available or a verified city match when possible. After forecasting and analysis finish, Polymarket Gamma matches both teams and kickoff time. One CLOB request retrieves the three 90-minute moneyline midpoints, with labeled Gamma prices when a midpoint is missing.
4. Touchline v3 needs five verified recent results per side. It builds dynamic team attack, defense and Elo ratings, estimates competition scoring and home advantage with shrinkage, and tracks rest and 3/5/10/20-game form. The last six years of eligible results are used. With at least 400 training examples and all classes present, a Dixon–Coles correction, logistic regression and gradient boosting are fit on the earliest 80%. The remaining dates select blend weights and temperature by log loss. Sparse data uses the ratings model alone, falling back to the original recent-form Poisson model if team histories are incomplete.
5. V3 keeps the v2 home-to-away probability ratio and estimates draws separately. It uses team strength differences, recent goal totals, low-scoring games and competition history. The last 20% of dates select a logistic or boosted draw estimate and its share by binary log loss. It retains v2 for small samples or if neither model beats the base draw loss. The highest probability always wins. No draw quotas, thresholds or outside predictions are used.
6. The only training inputs are completed regulation scores, kickoff time, competition and team/venue identities. Neither AI picks, public forecasts, odds, market prices nor article text enter the numerical model. Up to ten previous ESPN summaries per side supply observed shots, xG, possession, cards and related statistics when available. These and the squad, workload, travel and tactical observations support a separate AI assessment. Missing xG stays missing. The historical archive lacks these fields, so they currently receive zero weight in the local probabilities.
7. Touchline runs six fixture tools once per forecast and writes the report from verified evidence. In OpenRouter mode, Agno orders the contextual sections when there are two or more to rank. The request has an 18-second deadline and a 64-token output limit for Muse Ember. A failed or invalid ranking uses the local order. Expand **Evidence and agent activity** for source details, tool status, squad players, and paginated history. Saved runs can be reopened after a reload.

The live data feeds require internet access. Coach coverage depends on a matching fixture and the Sportmonks subscription. Starting lineups, weather, and Polymarket prices depend on fixture and provider availability.

## Prediction results

The app locks the first valid forecast per fixture, model and window. A local monitor checks analyzed fixtures every minute while the backend runs. Windows begin above 48 hours and at 48 hours, 24 hours, 6 hours, 60 minutes and 10 minutes before kickoff. It skips missed windows, changed fixtures and expired matches. The monitor runs the quantitative models and collects evidence without requesting paid AI predictions. The results board compares each window separately.

For optional AI forecasts on manual analysis, set `TOUCHLINE_MATCH_PICKS=1`, `GEMINI_API_KEY` and `OPENROUTER_API_KEY` in the backend environment. Recreate the backend to apply changes. **Analyze match** requests a regulation pick from Google Decision 1 and Muse Ember 1.1 for scheduled fixtures with enough history. Each model receives the same factual brief. Software forecasts, Polymarket prices and bookmaker lines are excluded. Missing sources remain unavailable. An unavailable provider can be retried by opening a new analysis before kickoff.

Open **Prediction results** at `/predictions`. The frontend reads `GET /predictions` via its existing `/football-api` proxy. Set `TOUCHLINE_BACKEND_URL` before building or starting Next.js when using a remote backend. The API supports `fixture_id` and omits private evidence. Settlement runs every 30 minutes and accepts matching ESPN fixtures with completed regulation scores. Changed schedules and unverified results remain unscored.

The original brief included Poisson estimates. The independent experiment removes those estimates and market data. The original enriched experiment included news. Current replays use structured observations and exclude article text. Both experiments also change the prompt and ask Muse for probabilities. Replays made after kickoff appear separately because a model may already know the result. The Poisson row is a separate statistical comparison.

### Independent offline evaluation

From the root, with Python 3.13 and the backend requirements installed, run `python backend/backtest.py`. It reads private evidence snapshots, `output/import.json` and the scored table in `output/prediction-results.md`. No provider tokens are required. Run `python backend/seed_history.py` to populate the SQLite file selected by DATABASE_PATH (default `data/touchline.sqlite3`) with score history alone. An empty deployment also accumulates results from analyzed fixtures.

| Test | Model | Correct | Log loss | Multiclass Brier |
|---|---|---:|---:|---:|
| Historical schedules | Reconstructed Poisson | 2,712/5,010 | 0.9843 | 0.5844 |
| Historical schedules | Touchline v2 | 2,766/5,010 | 0.9590 | 0.5680 |
| Frozen snapshots | Saved Poisson | 17/40 | 1.0260 | 0.6151 |
| Frozen snapshots | Original Gemini | 17/40 | 1.0855 | 0.6588 |
| Frozen snapshots | Original Muse | 17/40 | unavailable | unavailable |
| Frozen snapshots | Touchline v2 | 18/40 | 1.0630 | 0.6400 |

The historical test fits 14,001 examples before January 2025 and updates ratings as results arrive through the first archive cutoff in December 2026. The scoring sample requires adequate history for both models. Schedules cover selected teams and can miss matches. The old baseline is reconstructed on the available schedules. The 40-match comparison uses actual saved probabilities and sequentially rebuilds the archive from pre-match snapshots. It is a small retrospective check, with worse probability quality despite one more correct result. V2 expected 1,101.3 draws versus 1,096 observed in the larger test and 9.6 versus 15 in the smaller test. It never ranked a draw first in either sample. Post-kickoff AI replays are reported separately. The Results page shows this fixed experiment separately from ongoing predictions.

### Draw model comparison

The same chronological holdout gave v3 2,768/5,010 (55.25%), up 2 correct picks from v2 (55.21%). V3 picked 49 draws, including 17 correct (34.7% precision and 1.55% recall). It lost 15 correct v2 picks. 47 draw picks were in LALIGA 2. Draw Brier fell from 0.167777 to 0.167721, while total expected draws rose to 1,134.6 against 1,096 observed. Overall log loss fell from 0.9590 to 0.9587. The paired bootstrap interval includes zero. On the 40 frozen fixtures both scored 18/40 with zero draw picks. V3 log loss was 1.0486 and Brier was 0.6326. These are retrospective comparisons. The UI labels v3 as Touchline model, Muse Ember as Reasoning model and Google Decision as Decision model.

### Reproduce the AI benchmark

From the repository root with the backend dependencies and python-dotenv installed, run `python backend/replay.py` to resume missing responses in `output/experiments`. This uses provider quota. Run `python backend/export_predictions.py` to validate the fixtures and generate `output/import.json`. Both commands require private pre-match snapshots under `data/*/sessions/<fixture-id>/`. Keep the export private. Pipe the JSON file as UTF-8 to `docker compose exec -T backend python -m touchline.benchmarks` in the deployment directory. Repeated imports preserve existing predictions.

The optional `TOUCHLINE_ANALYSIS_MODE=compare` ranks report sections separately from predicting outcomes. The percentages in that section refer to section ordering.
