#!/usr/bin/env python3
"""Screen stocks by growth, profitability, and valuation using Financial Modeling Prep data.

Usage:
    python run_screener.py --sector Technology --min-market-cap 5000000000 --limit 25

Requires FMP_API_KEY to be set (see .env.example). Writes results.json,
results.csv, and dashboard.html (a self-contained, browsable report) to
the --output-dir (default: ./output).
"""

import argparse
import csv
import json
import sys
import time
from pathlib import Path
from typing import Any

from screener.fmp_client import (
    FMPError,
    get_financial_growth,
    get_key_metrics_ttm,
    get_ratios_ttm,
    screen_stocks,
)
from screener.scoring import StockMetrics, score_candidates

_TEMPLATE_PATH = Path(__file__).parent / "templates" / "dashboard_template.html"


def _first(data: dict[str, Any] | None, keys: list[str]) -> float | None:
    if not data:
        return None
    for key in keys:
        value = data.get(key)
        if value is not None:
            return float(value)
    return None


def build_candidate(profile: dict[str, Any]) -> StockMetrics | None:
    symbol = profile.get("symbol")
    if not symbol:
        return None

    try:
        growth = get_financial_growth(symbol)
        ratios = get_ratios_ttm(symbol)
        metrics = get_key_metrics_ttm(symbol)
    except FMPError as exc:
        print(f"  ! skipping {symbol}: {exc}", file=sys.stderr)
        return None

    return StockMetrics(
        symbol=symbol,
        company_name=profile.get("companyName", symbol),
        sector=profile.get("sector", "Unknown"),
        market_cap=profile.get("marketCap"),
        price=profile.get("price"),
        revenueGrowth=_first(growth, ["revenueGrowth"]),
        epsGrowth=_first(growth, ["epsgrowth", "epsGrowth", "epsdilutedGrowth"]),
        netProfitMargin=_first(ratios, ["netProfitMarginTTM", "netProfitMargin"]),
        grossProfitMargin=_first(ratios, ["grossProfitMarginTTM", "grossProfitMargin"]),
        returnOnEquity=_first(ratios, ["returnOnEquityTTM"]) or _first(metrics, ["roeTTM"]),
        peRatio=_first(ratios, ["peRatioTTM", "priceEarningsRatioTTM"]) or _first(metrics, ["peRatioTTM"]),
        pegRatio=_first(ratios, ["pegRatioTTM", "priceEarningsToGrowthRatioTTM"]),
    )


def run(args: argparse.Namespace) -> list[StockMetrics]:
    print(f"Fetching candidate universe (exchange={args.exchange}, sector={args.sector or 'any'})...")
    universe = screen_stocks(
        sector=args.sector,
        exchange=args.exchange,
        market_cap_more_than=args.min_market_cap,
        limit=args.limit,
    )
    print(f"  {len(universe)} candidates returned by stock-screener")

    candidates: list[StockMetrics] = []
    for i, profile in enumerate(universe, start=1):
        symbol = profile.get("symbol", "?")
        print(f"  [{i}/{len(universe)}] fetching fundamentals for {symbol}")
        candidate = build_candidate(profile)
        if candidate is not None:
            candidates.append(candidate)
        if args.sleep:
            time.sleep(args.sleep)

    print(f"Scoring {len(candidates)} candidates on growth, profitability & valuation...")
    return score_candidates(candidates)


def write_outputs(ranked: list[StockMetrics], output_dir: Path) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)

    rows = [
        {
            "symbol": c.symbol,
            "company_name": c.company_name,
            "sector": c.sector,
            "market_cap": c.market_cap,
            "price": c.price,
            "revenue_growth": c.revenueGrowth,
            "eps_growth": c.epsGrowth,
            "net_profit_margin": c.netProfitMargin,
            "gross_profit_margin": c.grossProfitMargin,
            "return_on_equity": c.returnOnEquity,
            "pe_ratio": c.peRatio,
            "peg_ratio": c.pegRatio,
            "growth_score": c.growth_score,
            "profitability_score": c.profitability_score,
            "valuation_score": c.valuation_score,
            "composite_score": c.composite_score,
        }
        for c in ranked
    ]

    json_path = output_dir / "results.json"
    json_path.write_text(json.dumps(rows, indent=2))
    print(f"Wrote {json_path}")

    csv_path = output_dir / "results.csv"
    with csv_path.open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()) if rows else [])
        writer.writeheader()
        writer.writerows(rows)
    print(f"Wrote {csv_path}")

    if _TEMPLATE_PATH.exists():
        template = _TEMPLATE_PATH.read_text()
        html = template.replace("__RESULTS_JSON__", json.dumps(rows))
        html_path = output_dir / "dashboard.html"
        html_path.write_text(html)
        print(f"Wrote {html_path} (open directly in a browser)")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--sector", default=None, help="FMP sector filter, e.g. Technology, Healthcare")
    parser.add_argument("--exchange", default="NASDAQ,NYSE", help="Comma-separated exchanges")
    parser.add_argument("--min-market-cap", type=float, default=2_000_000_000, help="Minimum market cap in USD")
    parser.add_argument("--limit", type=int, default=25, help="Max candidates to pull from the screener")
    parser.add_argument("--sleep", type=float, default=0.25, help="Seconds to sleep between per-symbol API calls")
    parser.add_argument("--output-dir", default="output", help="Directory to write results.json/csv/dashboard.html")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    ranked = run(args)
    if not ranked:
        print("No candidates scored — check your filters or API key.", file=sys.stderr)
        sys.exit(1)
    write_outputs(ranked, Path(args.output_dir))

    print("\nTop 10 by composite score:")
    for c in ranked[:10]:
        score = f"{c.composite_score:.1f}" if c.composite_score is not None else "n/a"
        print(f"  {c.symbol:<6} {score:>5}  {c.company_name}")


if __name__ == "__main__":
    main()
