"""Assemble a single-stock deep-dive report from FMP data."""

from datetime import date
from typing import Any

from screener.fmp_client import (
    FMPError,
    get_analyst_estimates,
    get_balance_sheets,
    get_cash_flow_statements,
    get_historical_prices,
    get_income_statements,
    get_profile,
    get_ratios_ttm,
)
from screener.glossary import GLOSSARY


def _num(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _first(data: dict[str, Any] | None, keys: list[str]) -> float | None:
    if not data:
        return None
    for key in keys:
        value = _num(data.get(key))
        if value is not None:
            return value
    return None


def _year_of(statement: dict[str, Any]) -> int | None:
    year = statement.get("calendarYear") or (statement.get("date") or "")[:4]
    try:
        return int(year)
    except (TypeError, ValueError):
        return None


def _pct_change(new: float | None, old: float | None) -> float | None:
    if new is None or old is None or old == 0:
        return None
    return (new - old) / abs(old)


def _safe(fetch, label: str, unavailable: list[str]):
    try:
        return fetch()
    except FMPError as exc:
        unavailable.append(f"{label}: {exc}")
        return None


def _merge_years(
    income: list[dict[str, Any]],
    cash_flow: list[dict[str, Any]],
    balance: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    by_year: dict[int, dict[str, Any]] = {}

    def slot(statement: dict[str, Any]) -> dict[str, Any] | None:
        year = _year_of(statement)
        if year is None:
            return None
        return by_year.setdefault(year, {"year": year})

    for s in income:
        row = slot(s)
        if row is None:
            continue
        row["revenue"] = _num(s.get("revenue"))
        row["net_income"] = _num(s.get("netIncome"))
        row["gross_profit"] = _num(s.get("grossProfit"))
        row["eps"] = _first(s, ["epsdiluted", "eps"])
        row["shares"] = _first(s, ["weightedAverageShsOutDil", "weightedAverageShsOut"])
    for s in cash_flow:
        row = slot(s)
        if row is None:
            continue
        row["operating_cash_flow"] = _num(s.get("operatingCashFlow"))
        row["free_cash_flow"] = _num(s.get("freeCashFlow"))
        capex = _num(s.get("capitalExpenditure"))
        row["capex"] = abs(capex) if capex is not None else None
    for s in balance:
        row = slot(s)
        if row is None:
            continue
        row["total_debt"] = _first(s, ["totalDebt", "netDebt"])
        row["cash"] = _first(s, ["cashAndCashEquivalents", "cashAndShortTermInvestments"])
        row["equity"] = _first(s, ["totalStockholdersEquity", "totalEquity"])

    return [by_year[y] for y in sorted(by_year)]


def _price_returns(history: list[dict[str, Any]]) -> tuple[dict[str, float | None], list[dict[str, Any]]]:
    closes = [(h["date"], _num(h.get("close"))) for h in history if h.get("date") and _num(h.get("close"))]
    returns: dict[str, float | None] = {"ytd": None, "1y": None, "3y": None, "5y": None}
    if not closes:
        return returns, []

    latest_date_str, latest_close = closes[-1]
    latest_date = date.fromisoformat(latest_date_str)

    def close_on_or_before(target: date) -> float | None:
        target_str = target.isoformat()
        best = None
        for d, c in closes:
            if d <= target_str:
                best = c
            else:
                break
        return best

    def years_back(n: int) -> date:
        try:
            return latest_date.replace(year=latest_date.year - n)
        except ValueError:
            return latest_date.replace(year=latest_date.year - n, day=28)

    returns["ytd"] = _pct_change(latest_close, close_on_or_before(date(latest_date.year - 1, 12, 31)))
    for n in (1, 3, 5):
        returns[f"{n}y"] = _pct_change(latest_close, close_on_or_before(years_back(n)))

    # One sample per month keeps the chart light.
    sampled: list[dict[str, Any]] = []
    seen_months: set[str] = set()
    for d, c in closes:
        month = d[:7]
        if month not in seen_months:
            seen_months.add(month)
            sampled.append({"date": d, "close": c})
    if sampled and sampled[-1]["date"] != latest_date_str:
        sampled.append({"date": latest_date_str, "close": latest_close})

    return returns, sampled


def _red_flags(report: dict[str, Any]) -> list[dict[str, str]]:
    flags: list[dict[str, str]] = []
    years = report["years"]
    latest = years[-1] if years else {}
    prior = years[-2] if len(years) > 1 else {}
    g = report["growth"]
    v = report["valuation"]
    b = report["balance"]

    if g.get("revenue_growth") is not None and g["revenue_growth"] < 0:
        flags.append({"title": "Sales are shrinking", "detail": f"Revenue fell {abs(g['revenue_growth']):.1%} last year. Growing companies usually don't do that."})
    if latest.get("net_income") is not None and latest["net_income"] < 0:
        flags.append({"title": "Losing money", "detail": "Net income was negative last year. The company spent more than it made."})
    if latest.get("free_cash_flow") is not None and latest["free_cash_flow"] < 0:
        flags.append({"title": "Burning cash", "detail": "Free cash flow was negative. It needed outside money (debt or new shares) to keep going."})
    if (
        latest.get("net_income") is not None and prior.get("net_income") is not None
        and latest.get("operating_cash_flow") is not None and prior.get("operating_cash_flow") is not None
        and latest["net_income"] > prior["net_income"] and latest["operating_cash_flow"] < prior["operating_cash_flow"]
    ):
        flags.append({"title": "Profit up, cash down", "detail": "Reported profit rose but actual cash from operations fell. Worth checking whether the profit is real."})
    if b.get("net_debt") is not None and b.get("cash") and b["net_debt"] > 2 * b["cash"]:
        flags.append({"title": "Heavy debt load", "detail": f"Net debt is more than double the cash on hand ({b['net_debt']/1e9:.1f}B vs {b['cash']/1e9:.1f}B). Interest payments eat profit, and a downturn hurts more."})
    if v.get("pe_ratio") is not None and v["pe_ratio"] > 40:
        flags.append({"title": "Expensive vs. profit", "detail": f"P/E of {v['pe_ratio']:.0f} means you're paying {v['pe_ratio']:.0f} years of today's profit. The market expects big growth; if it doesn't come, the stock can drop hard."})
    shares_first = years[0].get("shares") if years else None
    shares_last = latest.get("shares")
    dilution = _pct_change(shares_last, shares_first)
    if dilution is not None and dilution > 0.03:
        flags.append({"title": "Diluting shareholders", "detail": f"Share count grew {dilution:.1%} over {len(years)} years. Each share owns a smaller piece of the company than before."})
    r = report["range_52w"]
    price = report.get("price")
    if price and r.get("low") and r.get("high") and r["high"] > r["low"]:
        position = (price - r["low"]) / (r["high"] - r["low"])
        if position < 0.10:
            flags.append({"title": "Near 52-week low", "detail": "The price is within 10% of its lowest point this year. Could be a bargain or a sign something's wrong. Find out which."})
    return flags


def _summary(report: dict[str, Any]) -> list[str]:
    name = report["company_name"]
    years = report["years"]
    latest = years[-1] if years else {}
    g = report["growth"]
    m = report["margins"]
    v = report["valuation"]
    b = report["balance"]
    ret = report["returns"]
    lines: list[str] = []

    if latest.get("revenue") is not None:
        s = f"{name} brought in ${latest['revenue']/1e9:.1f}B in sales in {latest['year']}"
        if g.get("revenue_growth") is not None:
            direction = "up" if g["revenue_growth"] >= 0 else "down"
            s += f", {direction} {abs(g['revenue_growth']):.1%} from the year before"
        lines.append(s + ".")
    if latest.get("net_income") is not None:
        if latest["net_income"] >= 0:
            s = f"It kept ${latest['net_income']/1e9:.1f}B of that as profit"
            if m.get("net_margin") is not None:
                s += f" ({m['net_margin']:.0%} of every dollar)"
        else:
            s = f"It lost ${abs(latest['net_income'])/1e9:.1f}B"
        lines.append(s + ".")
    if latest.get("free_cash_flow") is not None:
        if latest["free_cash_flow"] >= 0:
            lines.append(f"After paying to run and grow the business, ${latest['free_cash_flow']/1e9:.1f}B of real cash was left over (free cash flow).")
        else:
            lines.append(f"It burned ${abs(latest['free_cash_flow'])/1e9:.1f}B more cash than it generated.")
    if b.get("net_debt") is not None:
        if b["net_debt"] <= 0:
            lines.append("It has more cash than debt, which is a strong position.")
        else:
            lines.append(f"It owes ${b['net_debt']/1e9:.1f}B more than it has in cash.")
    if v.get("pe_ratio") is not None and v["pe_ratio"] > 0:
        if v["pe_ratio"] < 15:
            verdict = "cheap by most standards"
        elif v["pe_ratio"] < 25:
            verdict = "around a typical price"
        elif v["pe_ratio"] < 40:
            verdict = "on the expensive side, so the market expects growth"
        else:
            verdict = "very expensive, so the market expects a lot of growth"
        lines.append(f"At a P/E of {v['pe_ratio']:.0f}, the stock is {verdict}.")
    if ret.get("1y") is not None:
        direction = "gained" if ret["1y"] >= 0 else "lost"
        s = f"The stock {direction} {abs(ret['1y']):.0%} over the past year"
        if ret.get("5y") is not None:
            direction5 = "up" if ret["5y"] >= 0 else "down"
            s += f" and is {direction5} {abs(ret['5y']):.0%} over five years"
        lines.append(s + ".")
    flags = report["red_flags"]
    if flags:
        lines.append(f"{len(flags)} red flag{'s' if len(flags) != 1 else ''} to look into below.")
    else:
        lines.append("No automatic red flags were triggered.")
    return lines


def build_report(symbol: str, years: int = 5) -> dict[str, Any]:
    symbol = symbol.strip().upper()
    unavailable: list[str] = []

    profile = get_profile(symbol)
    if profile is None:
        raise FMPError(f"No company profile found for {symbol}. Check the ticker.")

    income = _safe(lambda: get_income_statements(symbol, years), "income statement", unavailable) or []
    cash_flow = _safe(lambda: get_cash_flow_statements(symbol, years), "cash flow", unavailable) or []
    balance = _safe(lambda: get_balance_sheets(symbol, years), "balance sheet", unavailable) or []
    ratios = _safe(lambda: get_ratios_ttm(symbol), "ratios", unavailable)
    estimates_raw = _safe(lambda: get_analyst_estimates(symbol), "analyst estimates", unavailable) or []
    history = _safe(lambda: get_historical_prices(symbol), "price history", unavailable) or []

    year_rows = _merge_years(income, cash_flow, balance)
    latest = year_rows[-1] if year_rows else {}
    prior = year_rows[-2] if len(year_rows) > 1 else {}
    oldest = year_rows[0] if year_rows else {}

    revenue_cagr = None
    if len(year_rows) > 1 and oldest.get("revenue") and latest.get("revenue") and oldest["revenue"] > 0:
        span = latest["year"] - oldest["year"]
        if span > 0:
            revenue_cagr = (latest["revenue"] / oldest["revenue"]) ** (1 / span) - 1

    range_low = range_high = None
    range_str = profile.get("range") or ""
    if "-" in range_str:
        lo, _, hi = range_str.partition("-")
        range_low, range_high = _num(lo), _num(hi)

    returns, price_history = _price_returns(history)

    estimates = []
    for e in estimates_raw:
        year = _year_of(e)
        if year is None:
            continue
        estimates.append({
            "year": year,
            "revenue": _first(e, ["estimatedRevenueAvg", "revenueAvg"]),
            "eps": _first(e, ["estimatedEpsAvg", "epsAvg"]),
        })
    estimates.sort(key=lambda e: e["year"])
    if latest.get("year"):
        estimates = [e for e in estimates if e["year"] > latest["year"]]

    total_debt = latest.get("total_debt")
    cash = latest.get("cash")
    equity = latest.get("equity")

    report: dict[str, Any] = {
        "symbol": symbol,
        "company_name": profile.get("companyName", symbol),
        "sector": profile.get("sector") or "Unknown",
        "industry": profile.get("industry") or "",
        "description": profile.get("description") or "",
        "price": _num(profile.get("price")),
        "market_cap": _num(profile.get("mktCap")),
        "beta": _num(profile.get("beta")),
        "range_52w": {"low": range_low, "high": range_high},
        "dividend_yield": _first(ratios, ["dividendYielTTM", "dividendYieldTTM"]),
        "shares_outstanding": latest.get("shares"),
        "years": year_rows,
        "growth": {
            "revenue_growth": _pct_change(latest.get("revenue"), prior.get("revenue")),
            "net_income_growth": _pct_change(latest.get("net_income"), prior.get("net_income")),
            "eps_growth": _pct_change(latest.get("eps"), prior.get("eps")),
            "fcf_growth": _pct_change(latest.get("free_cash_flow"), prior.get("free_cash_flow")),
            "revenue_cagr": revenue_cagr,
        },
        "margins": {
            "net_margin": (latest["net_income"] / latest["revenue"]) if latest.get("revenue") and latest.get("net_income") is not None else None,
            "gross_margin": (latest["gross_profit"] / latest["revenue"]) if latest.get("revenue") and latest.get("gross_profit") is not None else None,
        },
        "valuation": {
            "pe_ratio": _first(ratios, ["peRatioTTM", "priceEarningsRatioTTM"]),
            "peg_ratio": _first(ratios, ["pegRatioTTM", "priceEarningsToGrowthRatioTTM"]),
            "ps_ratio": _first(ratios, ["priceToSalesRatioTTM", "priceSalesRatioTTM"]),
            "roe": _first(ratios, ["returnOnEquityTTM"]),
        },
        "balance": {
            "total_debt": total_debt,
            "cash": cash,
            "net_debt": (total_debt - cash) if total_debt is not None and cash is not None else None,
            "debt_to_equity": (total_debt / equity) if total_debt is not None and equity else None,
        },
        "returns": returns,
        "price_history": price_history,
        "estimates": estimates,
        "unavailable": unavailable,
        "glossary": {key: {"term": term, "explanation": text} for key, (term, text) in GLOSSARY.items()},
    }
    report["red_flags"] = _red_flags(report)
    report["summary"] = _summary(report)
    return report
