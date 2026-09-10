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


def _money(value: float | None) -> str:
    if value is None:
        return "n/a"
    sign = "-" if value < 0 else ""
    value = abs(value)
    if value >= 1e12:
        return f"{sign}${value / 1e12:.2f}T"
    if value >= 1e9:
        return f"{sign}${value / 1e9:.1f}B"
    if value >= 1e6:
        return f"{sign}${value / 1e6:.0f}M"
    return f"{sign}${value:,.0f}"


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
        total_debt = _num(s.get("totalDebt"))
        if total_debt is None:
            long_term, short_term = _num(s.get("longTermDebt")), _num(s.get("shortTermDebt"))
            if long_term is not None or short_term is not None:
                total_debt = (long_term or 0.0) + (short_term or 0.0)
        row["total_debt"] = total_debt
        row["cash"] = _first(s, ["cashAndShortTermInvestments", "cashAndCashEquivalents"])
        row["equity"] = _first(s, ["totalStockholdersEquity", "totalEquity"])

    return [by_year[y] for y in sorted(by_year)]


def _price_returns(history: list[dict[str, Any]]) -> tuple[dict[str, float | None], list[dict[str, Any]]]:
    closes = [(h["date"], _num(h.get("close"))) for h in history if h.get("date") and _num(h.get("close"))]
    returns: dict[str, float | None] = {"ytd": None, "1y": None, "3y": None, "5y": None}
    if not closes:
        return returns, []

    latest_date_str, latest_close = closes[-1]
    latest_date = date.fromisoformat(latest_date_str)
    first_date_str = closes[0][0]

    def close_on_or_before(target: date) -> float | None:
        target_str = target.isoformat()
        if target_str < first_date_str:
            return None  # history doesn't reach back that far; don't fake it with the earliest close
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

    # Last trading day of each month, so the chart shows true month-end closes.
    by_month: dict[str, dict[str, Any]] = {}
    for d, c in closes:
        by_month[d[:7]] = {"date": d, "close": c}
    sampled = [by_month[m] for m in sorted(by_month)]

    return returns, sampled


def _years_to_repay(net_debt: float | None, operating_cash_flow: float | None) -> float | None:
    if net_debt is None or net_debt <= 0:
        return None
    if operating_cash_flow is None or operating_cash_flow <= 0:
        return float("inf")
    return net_debt / operating_cash_flow


def _price_path(price: float | None, pe: float, target_pe: float) -> str:
    """How this stock could become reasonably priced: a modest pullback, or earnings
    growing into the price. Quoting a target price only helps when the implied drop is
    plausible - 'wait for an 86% crash' is arithmetic, not advice."""
    drop = 1 - target_pe / pe
    if price and drop < 0.40:
        return f"A pullback toward a P/E of {target_pe:.0f} (roughly ${price * target_pe / pe:,.0f} a share) with the business unchanged"
    growth_needed = pe / target_pe
    return (
        f"Earnings growing into the price: profit would need to roughly {growth_needed:.0f}x "
        f"to justify today's price at a P/E of {target_pe:.0f}. Watch whether each quarter moves toward that"
    )


def _red_flags(report: dict[str, Any]) -> list[dict[str, str]]:
    flags: list[dict[str, str]] = []
    years = report["years"]
    latest = years[-1] if years else {}
    prior = years[-2] if len(years) > 1 else {}
    g = report["growth"]
    v = report["valuation"]
    b = report["balance"]
    span = (latest.get("year") - years[0]["year"]) if len(years) > 1 else 0

    if g.get("revenue_growth") is not None and g["revenue_growth"] < 0:
        flags.append({"title": "Sales are shrinking", "detail": f"Revenue fell {abs(g['revenue_growth']):.1%} last year. Healthy companies usually grow; find out why this one didn't."})
    if latest.get("net_income") is not None and latest["net_income"] < 0:
        flags.append({"title": "Losing money", "detail": f"It lost {_money(abs(latest['net_income']))} last year after all expenses. Some young companies do this on purpose while growing; mature ones shouldn't."})
    if latest.get("free_cash_flow") is not None and latest["free_cash_flow"] < 0:
        flags.append({"title": "Negative free cash flow", "detail": f"After paying to run and expand the business, it spent {_money(abs(latest['free_cash_flow']))} more cash than it brought in. It covered the gap from savings, borrowing, or issuing shares. Fine for a year of heavy investment; a problem if it keeps happening."})
    if (
        latest.get("net_income") is not None and prior.get("net_income") is not None
        and latest.get("operating_cash_flow") is not None and prior.get("operating_cash_flow") is not None
        and latest["net_income"] > prior["net_income"] and latest["operating_cash_flow"] < prior["operating_cash_flow"]
    ):
        flags.append({"title": "Profit up, cash down", "detail": "Reported profit rose but actual cash from operations fell. Accounting profit can be nudged; cash can't. Worth checking why they disagree."})
    repay = _years_to_repay(b.get("net_debt"), latest.get("operating_cash_flow"))
    if repay is not None and repay == float("inf"):
        flags.append({"title": "Heavy debt, no cash flow to cover it", "detail": f"It owes {_money(b['net_debt'])} more than it holds in cash and isn't generating operating cash to pay it down."})
    elif repay is not None and repay > 4:
        flags.append({"title": "Heavy debt load", "detail": f"Net debt is {_money(b['net_debt'])}. At the current rate of cash generation, paying it off would take about {repay:.0f} years. Interest eats into profit, and a downturn hurts more."})
    if v.get("pe_ratio") is not None and v["pe_ratio"] > 40:
        flags.append({"title": "Expensive vs. profit", "detail": f"A P/E of {v['pe_ratio']:.0f} means you pay ${v['pe_ratio']:.0f} for each $1 of yearly profit. The market is betting on big growth; if it doesn't arrive, the stock can drop hard."})
    shares_first = years[0].get("shares") if years else None
    dilution = _pct_change(latest.get("shares"), shares_first)
    if dilution is not None and dilution > 0.03 and span > 0:
        flags.append({"title": "Diluting shareholders", "detail": f"Share count grew {dilution:.1%} over {span} years. Each share now owns a smaller piece of the company."})
    r = report["range_52w"]
    price = report.get("price")
    if price and r.get("low") and r.get("high") and r["high"] > r["low"]:
        position = (price - r["low"]) / (r["high"] - r["low"])
        if position < 0.10:
            flags.append({"title": "Near 52-week low", "detail": "The price is within 10% of its lowest point this year. Could be a bargain, could be a warning. Find out which."})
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
        s = f"{name} brought in {_money(latest['revenue'])} in sales in {latest['year']}"
        if g.get("revenue_growth") is not None:
            direction = "up" if g["revenue_growth"] >= 0 else "down"
            s += f", {direction} {abs(g['revenue_growth']):.1%} from the year before"
        lines.append(s + ".")
    if latest.get("net_income") is not None:
        if latest["net_income"] >= 0:
            s = f"It kept {_money(latest['net_income'])} of that as profit"
            if m.get("net_margin") is not None:
                s += f" ({m['net_margin']:.0%} of every dollar)"
        else:
            s = f"It lost {_money(abs(latest['net_income']))} after all expenses"
        lines.append(s + ".")
    if latest.get("free_cash_flow") is not None:
        if latest["free_cash_flow"] >= 0:
            lines.append(f"After paying to run and grow the business, {_money(latest['free_cash_flow'])} of real cash was left over (free cash flow).")
        else:
            lines.append(f"After paying to run and grow the business, it spent {_money(abs(latest['free_cash_flow']))} more cash than it brought in (negative free cash flow).")
    if b.get("net_debt") is not None:
        if b["net_debt"] <= 0:
            lines.append("It holds more cash than debt, which is a strong position.")
        else:
            lines.append(f"It owes {_money(b['net_debt'])} more than it holds in cash.")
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
    elif latest.get("net_income") is not None and latest["net_income"] < 0:
        lines.append("There's no P/E ratio because the company isn't profitable yet.")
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


def _verdict(report: dict[str, Any]) -> dict[str, Any]:
    """A rules-based 'would I buy this' read. Two sub-scores: how good the business is,
    and whether the price is reasonable. The label comes from the combination."""
    years = report["years"]
    latest = years[-1] if years else {}
    g, m, v, b, ret = report["growth"], report["margins"], report["valuation"], report["balance"], report["returns"]
    likes: list[str] = []
    worries: list[str] = []
    change_mind: list[str] = []
    missing: list[str] = []
    business = 0
    price_score = 0

    rg = g.get("revenue_growth")
    if rg is None:
        missing.append("revenue growth")
    elif rg >= 0.10:
        business += 2; likes.append(f"Sales are growing fast ({rg:.0%} last year)")
    elif rg >= 0.03:
        business += 1; likes.append(f"Sales are growing steadily ({rg:.0%} last year)")
    elif rg < 0:
        business -= 2; worries.append(f"Sales are shrinking ({rg:.0%} last year)")
    else:
        worries.append("Sales are basically flat")

    eg = g.get("eps_growth")
    if eg is not None:
        if eg >= 0.10:
            business += 1; likes.append(f"Profit per share is up {eg:.0%}")
        elif eg < -0.10:
            business -= 1; worries.append(f"Profit per share fell {abs(eg):.0%}")

    nm = m.get("net_margin")
    if nm is None:
        missing.append("profit margin")
    elif nm >= 0.15:
        business += 2; likes.append(f"Keeps {nm:.0%} of every sales dollar as profit, a strong margin")
    elif nm > 0.05:
        business += 1; likes.append(f"Profitable, keeping {nm:.0%} of every sales dollar")
    elif nm >= 0:
        worries.append(f"Thin margins: only {nm:.0%} of sales becomes profit")
    else:
        business -= 2; worries.append("Not profitable")

    fcf = latest.get("free_cash_flow")
    if fcf is None:
        missing.append("free cash flow")
    elif fcf > 0:
        business += 1
        if g.get("fcf_growth") is not None and g["fcf_growth"] > 0:
            likes.append(f"Generates real cash ({_money(fcf)}), and more than last year")
        else:
            likes.append(f"Generates real cash ({_money(fcf)} free cash flow)")
    else:
        business -= 2; worries.append(f"Spends more cash than it makes after investing in the business ({_money(fcf)})")

    roe = v.get("roe")
    if roe is not None and roe >= 0.15 and nm is not None and nm > 0:
        business += 1; likes.append(f"Earns a {roe:.0%} return on shareholders' money")

    net_debt = b.get("net_debt")
    repay = _years_to_repay(net_debt, latest.get("operating_cash_flow"))
    if net_debt is None:
        missing.append("debt")
    elif net_debt <= 0:
        business += 1; likes.append("Holds more cash than debt")
    elif repay == float("inf"):
        business -= 2; worries.append(f"Owes {_money(net_debt)} net and isn't generating cash to pay it down")
    elif repay > 4:
        business -= 2; worries.append(f"Heavy debt: about {repay:.0f} years of cash flow to pay off {_money(net_debt)}")
        change_mind.append("Debt coming down, or cash flow growing fast enough to cover it comfortably")
    elif repay > 2:
        business -= 1; worries.append(f"Meaningful debt: about {repay:.0f} years of cash flow to pay off")

    shares_first = years[0].get("shares") if years else None
    dilution = _pct_change(latest.get("shares"), shares_first)
    if dilution is not None:
        if dilution > 0.03:
            business -= 1; worries.append(f"Share count up {dilution:.0%}, so each share owns less")
        elif dilution < -0.03:
            business += 1; likes.append(f"Buying back shares (count down {abs(dilution):.0%}), so each share owns more")

    pe = v.get("pe_ratio")
    peg = v.get("peg_ratio")
    price = report.get("price")
    if pe is None or pe <= 0:
        if nm is not None and nm < 0:
            price_score -= 1
        else:
            missing.append("P/E ratio")
    elif pe < 15:
        price_score += 2; likes.append(f"Cheap: P/E of {pe:.0f}")
    elif pe < 25:
        price_score += 1; likes.append(f"Reasonably priced: P/E of {pe:.0f}")
    elif pe < 40:
        price_score -= 1; worries.append(f"Pricey: P/E of {pe:.0f}, so the growth has to keep coming")
        change_mind.append(_price_path(price, pe, 25))
    else:
        price_score -= 2; worries.append(f"Very expensive: P/E of {pe:.0f}, so a lot of good news is already in the price")
        change_mind.append(_price_path(price, pe, 30))
    if peg is not None and peg > 0:
        if peg < 1:
            price_score += 1; likes.append("Growth is fast enough to justify the price (PEG under 1)")
        elif peg > 2.5:
            price_score -= 1; worries.append("The price has run ahead of the growth (PEG over 2.5)")

    r1 = ret.get("1y")
    if r1 is not None and r1 > 1.0:
        price_score -= 1; worries.append(f"Up {r1:.0%} in a year. Runs like that often pause or reverse")

    # A company can score badly on growth while still being financially solid. The label may
    # still be "pass", but the reason must be the right one - "struggling" is wrong for a
    # profitable, cash-generating business with a fortress balance sheet.
    financially_sound = (
        latest.get("net_income") is not None and latest["net_income"] > 0
        and fcf is not None and fcf > 0
        and (net_debt is None or net_debt <= 0 or (repay is not None and repay != float("inf") and repay <= 2))
    )

    if latest.get("net_income") is not None and latest["net_income"] < 0 and fcf is not None and fcf < 0:
        label, headline = "I'd pass", "It's losing money and burning cash. Until both turn around, this is a bet on a story, not a business."
        change_mind.append("Two straight years of positive free cash flow")
    elif business >= 4 and price_score >= 0:
        label, headline = "I'd buy", "A strong business at a fair price. That combination is rare, and it's what you want."
    elif business >= 4:
        label, headline = "Good company, wrong price", "The business is strong, but you'd be paying up for it. I'd put it on a watchlist and wait for a better entry."
    elif business >= 1 and price_score >= 1:
        label, headline = "Maybe, as a small position", "A decent business that isn't overpriced. Nothing exciting, nothing alarming."
    elif business >= 1:
        label = "I'd hold off"
        if likes and price_score <= -2:
            headline = "There are real strengths here, but the drags (see the worries) plus a very high price leave no room for error. I'd wait for one of those to improve."
        elif likes and worries:
            headline = "Strengths and weaknesses roughly cancel out, and the price doesn't compensate you for the risk. Watch it; don't buy it yet."
        else:
            headline = "The business is okay but not special, and the price doesn't leave much room for error."
        change_mind.append("A cheaper price, or a clear pickup in sales and profit growth")
    elif financially_sound and price_score <= -2:
        label = "I'd pass at this price"
        headline = (
            "The company itself is solid — profitable, generating cash, and not in debt trouble. "
            "The problem is entirely what you'd pay for it: the price already assumes years of growth "
            "that the recent numbers aren't delivering. Good company, bad entry point."
        )
        change_mind.append("Growth restarting — a couple of quarters of rising sales and profit would change the story")
    elif financially_sound:
        label = "I'd hold off"
        headline = (
            "Financially sound — it makes money, generates cash, and carries no debt problem — but growth "
            "has stalled, and that's what you'd be buying it for. I'd wait for evidence the business is "
            "moving again."
        )
        change_mind.append("Sales and profit growing again for two or more quarters")
    else:
        label, headline = "I'd pass", "The numbers show a struggling business. There are easier places to put money."
        change_mind.append("Sales and profit growing again, with positive free cash flow")

    if not change_mind:
        change_mind.append("A sharp change in sales, profit, or cash flow in the next report")

    key_missing = [k for k in missing if k in ("revenue growth", "profit margin", "free cash flow", "P/E ratio")]
    confidence = "high" if not key_missing else ("medium" if len(key_missing) == 1 else "low")

    return {
        "label": label,
        "headline": headline,
        "likes": likes,
        "worries": worries,
        "change_mind": change_mind,
        "confidence": confidence,
        "missing": missing,
        "business_score": business,
        "price_score": price_score,
    }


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

    price = _num(profile.get("price"))
    returns, price_history = _price_returns(history)

    dividend_yield = _first(ratios, ["dividendYielTTM", "dividendYieldTTM"])
    if dividend_yield is None and price:
        last_div = _num(profile.get("lastDiv"))
        if last_div is not None:
            dividend_yield = last_div / price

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
        "price": price,
        "market_cap": _num(profile.get("mktCap")),
        "beta": _num(profile.get("beta")),
        "range_52w": {"low": range_low, "high": range_high},
        "dividend_yield": dividend_yield,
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
            "years_to_repay": None,
        },
        "returns": returns,
        "price_history": price_history,
        "estimates": estimates,
        "unavailable": unavailable,
        "glossary": {key: {"term": term, "explanation": text} for key, (term, text) in GLOSSARY.items()},
    }
    repay = _years_to_repay(report["balance"]["net_debt"], latest.get("operating_cash_flow"))
    report["balance"]["years_to_repay"] = None if repay is None or repay == float("inf") else repay
    report["red_flags"] = _red_flags(report)
    report["summary"] = _summary(report)
    report["verdict"] = _verdict(report)
    return report
