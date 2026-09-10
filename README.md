# Stock Screener — Growth & Profitability

Screens a universe of stocks using [Financial Modeling Prep](https://financialmodelingprep.com/)
data, scores each one on revenue/EPS growth and margin/ROE profitability, and
produces a ranked table plus a self-contained HTML dashboard.

## Setup

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # then edit .env and set FMP_API_KEY
```

Get a free API key at https://site.financialmodelingprep.com/developer/docs.
The free tier is rate-limited (250 requests/day), so start with a small `--limit`.

## Usage

```bash
python run_screener.py --sector Technology --min-market-cap 5000000000 --limit 25
```

Options:

| Flag | Default | Description |
|---|---|---|
| `--sector` | any | FMP sector filter, e.g. `Technology`, `Healthcare` |
| `--exchange` | `NASDAQ,NYSE` | Comma-separated exchanges |
| `--min-market-cap` | `2000000000` | Minimum market cap in USD |
| `--limit` | `25` | Max candidates pulled from the FMP screener |
| `--sleep` | `0.25` | Seconds between per-symbol API calls (rate-limit friendly) |
| `--output-dir` | `output` | Where results.json / results.csv / dashboard.html are written |

This writes to `output/`:

- **`results.json`** / **`results.csv`** — full ranked data
- **`dashboard.html`** — open directly in a browser; no server needed. Includes
  a sortable/filterable results table and a growth-vs-profitability chart.

## How scoring works

For each candidate, five FMP metrics are pulled: revenue growth, EPS growth,
net profit margin, gross profit margin, and return on equity. Each metric is
converted to a percentile rank (0–100) **within that run's candidate set**, then:

- **Growth score** = average of revenue growth and EPS growth percentiles
- **Profitability score** = average of net margin, gross margin, and ROE percentiles
- **Composite score** = average of growth and profitability scores

Scores are relative to the screened universe, not an absolute benchmark —
re-running with different filters changes the comparison set and therefore
the scores. A stock missing a metric is scored on whichever metrics are
available (shown as `—` for the missing ones).

## Project layout

```
screener/
  config.py       # API key loading
  fmp_client.py   # FMP REST wrapper (stock-screener, financial-growth, ratios-ttm, key-metrics-ttm)
  scoring.py       # percentile-rank scoring
run_screener.py    # CLI entrypoint
templates/
  dashboard_template.html  # dashboard shell; results are embedded as JSON at generation time
```

This is a research/screening tool, not investment advice.
