#!/usr/bin/env python3
"""Generate a plain-English deep-dive report for a single stock.

Usage:
    python stock_report.py ORCL
    python stock_report.py AAPL --years 7 --output-dir output

Requires FMP_API_KEY (see .env.example). Writes <SYMBOL>_report.html and
<SYMBOL>_report.json to --output-dir. Open the HTML directly in a browser.
"""

import argparse
import json
import sys
from pathlib import Path

from screener.fmp_client import FMPError
from screener.report import build_report

_TEMPLATE_PATH = Path(__file__).parent / "templates" / "report_template.html"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("symbol", help="Ticker symbol, e.g. ORCL")
    parser.add_argument("--years", type=int, default=5, help="Years of financial history to pull")
    parser.add_argument("--output-dir", default="output", help="Directory to write the report into")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    symbol = args.symbol.strip().upper()
    print(f"Building report for {symbol}...")
    try:
        report = build_report(symbol, years=args.years)
    except FMPError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        sys.exit(1)

    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    json_path = output_dir / f"{symbol}_report.json"
    json_path.write_text(json.dumps(report, indent=2))
    print(f"Wrote {json_path}")

    html = _TEMPLATE_PATH.read_text().replace("__REPORT_JSON__", json.dumps(report))
    html_path = output_dir / f"{symbol}_report.html"
    html_path.write_text(html)
    print(f"Wrote {html_path} (open directly in a browser)")

    print()
    for line in report["summary"]:
        print(f"  {line}")
    verdict = report["verdict"]
    print(f"\nIf it were my money: {verdict['label']} ({verdict['confidence']} confidence)")
    print(f"  {verdict['headline']}")
    if report["unavailable"]:
        print("\nSome data was not available (often a plan limit on the FMP free tier):", file=sys.stderr)
        for item in report["unavailable"]:
            print(f"  - {item}", file=sys.stderr)


if __name__ == "__main__":
    main()
