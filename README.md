# Transit Signage Market Intelligence Dashboard

A single-page React dashboard that pulls real GTFS transit-agency data and
uses Claude to surface market-research signals for a transit signage
hardware/software company (Luminator Technology Group).

## What it does

- **Agency Explorer** — live list of U.S. transit agencies with a
  Signage Health Score (0–100) and color-coded status (Healthy / Aging / Critical).
- **Market Signals** — for the selected agency, generates AI insights:
  signage risk factors, rider pain points, and a 1–10 Upgrade Opportunity Score
  with rationale. Uses the Anthropic API (Claude Sonnet 4).
- **Competitor Gap Analysis** — static matrix comparing Luminator against
  Daktronics, Hanover Displays, Nexcom, and Transign.
- **Summary Bar** — live stats across the loaded dataset.

## Data sources

1. [MobilityData GTFS catalog](https://bit.ly/catalogs-csv) (CSV)
2. [511 SF Bay Open API](https://api.511.org/transit/agencies?api_key=TEST&format=json)
3. Curated fallback of 10 major U.S. agencies (MTA, BART, CTA, WMATA, AC Transit,
   SEPTA, MBTA, LA Metro, Sound Transit, MARTA) — always loaded so the dashboard
   has something to show if the external APIs fail or hit CORS.

## Run locally

```bash
cd transit-signage
npm install
npm run dev
```

Then open http://localhost:5173.

## Tech stack

- React 18 + Vite
- No external CSS framework — all styling is inline
- No backend — every API call runs from the browser
- Graceful fallback when the Anthropic API or external GTFS sources are unreachable

## Files

- [src/App.jsx](src/App.jsx) — full app, one component file
- [src/main.jsx](src/main.jsx) — React entry point
- [index.html](index.html) — HTML shell + global styles
- [vite.config.js](vite.config.js) — dev-server config

## Notes

- The MobilityData catalog and 511 Bay endpoints may be blocked by CORS in some
  browsers; if so, the dashboard still works with the curated fallback set.
- The Anthropic API call in the browser expects no API key (pattern provided by
  the task). If the call fails, the UI shows a heuristic fallback and a
  "Retry AI" button.
