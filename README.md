# Stock Screener — Growth, Profitability & Valuation

Screens a universe of stocks using [Financial Modeling Prep](https://financialmodelingprep.com/)
data, scores each one on growth (revenue/EPS), profitability (margins/ROE), and
valuation (P/E, PEG), and produces a ranked table plus a self-contained HTML dashboard.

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

Or score specific tickers against each other instead of screening a whole universe:

```bash
python run_screener.py --symbols ORCL,MSFT,SAP,IBM,NOW,CRM
```

Options:

| Flag | Default | Description |
|---|---|---|
| `--symbols` | none | Comma-separated tickers to score against each other. Bypasses the universe screen. |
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

## Single-stock deep dive

```bash
python stock_report.py ORCL
```

Writes `output/ORCL_report.html`: one page covering revenue and profit by
year, cash flow, growth rates, margins, stock price returns (YTD / 1y / 3y /
5y), analyst estimates, valuation (P/E, PEG, P/S), balance sheet (debt vs.
cash), share count, dividend, beta, and 52-week range.

Three things make it beginner-friendly:

- **A plain-English summary** at the top, and a **`?` button next to every
  number** that explains what it means and why you'd care, without jargon.
- **Automatic red flags** — shrinking sales, negative profit or cash flow,
  debt that would take over four years of cash flow to repay, a P/E over 40,
  shareholder dilution, price near its 52-week low. These aren't verdicts;
  they're the things to look into before buying.
- **A verdict at the bottom** ("If it were my money") — a straight answer:
  *I'd buy*, *Good company, wrong price*, *Maybe, as a small position*, *I'd
  hold off*, or *I'd pass* — with what's good, what's worrying, and what
  would change the call. It's scored by fixed rules on the numbers (the `?`
  explains exactly how), so it can't see product quality, competition,
  management, or news. Treat it as where to start, not where to stop.

Some sections (analyst estimates, full price history) may be unavailable on
the FMP free tier; the report says so rather than failing.

## How scoring works

For each candidate, seven FMP metrics are pulled: revenue growth, EPS growth,
net profit margin, gross profit margin, return on equity, P/E ratio, and PEG
ratio. Each metric is converted to a percentile rank (0–100) **within that
run's candidate set**, then:

- **Growth score** = average of revenue growth and EPS growth percentiles
- **Profitability score** = average of net margin, gross margin, and ROE percentiles
- **Valuation score** = average of P/E and PEG percentiles, **inverted** so a
  cheaper stock scores higher. A negative P/E or PEG (no earnings) is treated
  as missing rather than as "cheap".
- **Composite score** = average of the three group scores

Reading the result: a high growth + profitability score means a strong
business; a high valuation score means the market isn't already charging a
premium for it. The composite favors stocks that are strong on all three, so
a great company at a sky-high price will rank below a good company at a fair
price.

Scores are relative to the screened universe, not an absolute benchmark —
re-running with different filters changes the comparison set and therefore
the scores. This is why `--symbols` wants a peer group, not one ticker: a
single stock ranked against itself scores 50 on everything. Its raw metrics
(growth, margins, P/E) are still meaningful; the percentile scores aren't. A stock missing a metric is scored on whichever metrics are
available (shown as `—` for the missing ones).

## Project layout

```
screener/
  config.py       # API key loading
  fmp_client.py   # FMP REST wrapper (stock-screener, financial-growth, ratios-ttm, key-metrics-ttm)
  scoring.py      # percentile-rank scoring (growth, profitability, valuation, composite)
run_screener.py    # CLI entrypoint
templates/
  dashboard_template.html  # dashboard shell; results are embedded as JSON at generation time
```

This is a research/screening tool, not investment advice.
