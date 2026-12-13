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
5. Touchline runs six fixture tools once per forecast and writes the report from verified evidence. In OpenRouter mode, Agno orders the contextual sections when there are two or more to rank. The request has an 18-second deadline and a 64-token output limit for the default Nemotron 3.5 Lightning model. A failed or invalid ranking uses the local order. Expand **Evidence and agent activity** for source details, tool status, squad players, and paginated history. Saved runs can be reopened after a reload.

The live data feeds require internet access. Coach coverage depends on a matching fixture and the Sportmonks subscription. Starting lineups, weather, and Polymarket prices depend on fixture and provider availability.

## Compare Gemini Decision 1 with the OpenRouter LLM

Set `TOUCHLINE_ANALYSIS_MODE=compare`, `GEMINI_API_KEY`, and `OPENROUTER_API_KEY` in the root `.env`. Use `OPENROUTER_MODEL` to change the baseline LLM. Run `docker compose up --build -d` to apply the configuration, then open an upcoming fixture and click **Analyze match**. The **Model comparison** panel is saved with the run.

The models receive the same numbered context and fixed 90-minute forecast. The OpenRouter LLM returns a full order. Gemini answers which section belongs first, and Touchline sorts the sections by the returned first-choice probabilities. The panel shows the resulting order, response times, reported token usage, and whether the rankings agree. The percentages beside Gemini’s sections describe its first choice. The **Prediction** panel shows the Poisson match probabilities. [Gemini Decisions API reference](https://aistudio.google.com/api-reference/decisions)

Both models run in parallel when the fixture has at least two context sections to rank. If either provider is unavailable, the local report and any successful ranking remain available. The API keys stay in backend configuration.
