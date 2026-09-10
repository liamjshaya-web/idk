"""Thin client for the Financial Modeling Prep (FMP) REST API."""

import time
from typing import Any

import requests

from screener.config import FMP_BASE_URL, require_api_key

_MAX_RETRIES = 3
_TIMEOUT_SECONDS = 15


class FMPError(RuntimeError):
    pass


def _get(path: str, params: dict[str, Any] | None = None) -> Any:
    api_key = require_api_key()
    params = dict(params or {})
    params["apikey"] = api_key
    url = f"{FMP_BASE_URL}/{path}"

    last_error: Exception | None = None
    for attempt in range(1, _MAX_RETRIES + 1):
        try:
            response = requests.get(url, params=params, timeout=_TIMEOUT_SECONDS)
        except requests.RequestException as exc:
            last_error = exc
            time.sleep(attempt)
            continue

        if response.status_code == 429:
            last_error = FMPError(f"Rate limited on {path}")
            time.sleep(attempt * 2)
            continue

        if not response.ok:
            raise FMPError(
                f"FMP request failed ({response.status_code}) for {path}: {response.text[:200]}"
            )

        data = response.json()
        if isinstance(data, dict) and "Error Message" in data:
            raise FMPError(f"FMP error for {path}: {data['Error Message']}")
        return data

    raise FMPError(f"FMP request failed after {_MAX_RETRIES} attempts for {path}: {last_error}")


def screen_stocks(
    *,
    sector: str | None = None,
    exchange: str = "NASDAQ,NYSE",
    market_cap_more_than: float = 2_000_000_000,
    limit: int = 50,
) -> list[dict[str, Any]]:
    """Return a candidate universe of actively traded stocks via FMP's stock-screener."""
    params: dict[str, Any] = {
        "marketCapMoreThan": market_cap_more_than,
        "exchange": exchange,
        "isActivelyTrading": "true",
        "isEtf": "false",
        "isFund": "false",
        "limit": limit,
    }
    if sector:
        params["sector"] = sector
    result = _get("stock-screener", params)
    return result if isinstance(result, list) else []


def get_profile(symbol: str) -> dict[str, Any] | None:
    """Company profile (name, sector, market cap, price) for a single symbol."""
    result = _get(f"profile/{symbol}")
    return result[0] if isinstance(result, list) and result else None


def get_financial_growth(symbol: str) -> dict[str, Any] | None:
    """Latest annual revenue/EPS growth figures for a symbol."""
    result = _get(f"financial-growth/{symbol}", {"period": "annual", "limit": 1})
    return result[0] if isinstance(result, list) and result else None


def get_ratios_ttm(symbol: str) -> dict[str, Any] | None:
    """Trailing-twelve-month margin and return ratios for a symbol."""
    result = _get(f"ratios-ttm/{symbol}")
    return result[0] if isinstance(result, list) and result else None


def get_key_metrics_ttm(symbol: str) -> dict[str, Any] | None:
    """Trailing-twelve-month key metrics (ROE, ROIC, etc.) for a symbol."""
    result = _get(f"key-metrics-ttm/{symbol}")
    return result[0] if isinstance(result, list) and result else None


def _annual_statements(kind: str, symbol: str, years: int) -> list[dict[str, Any]]:
    result = _get(f"{kind}/{symbol}", {"period": "annual", "limit": years})
    return result if isinstance(result, list) else []


def get_income_statements(symbol: str, years: int = 5) -> list[dict[str, Any]]:
    return _annual_statements("income-statement", symbol, years)


def get_cash_flow_statements(symbol: str, years: int = 5) -> list[dict[str, Any]]:
    return _annual_statements("cash-flow-statement", symbol, years)


def get_balance_sheets(symbol: str, years: int = 5) -> list[dict[str, Any]]:
    return _annual_statements("balance-sheet-statement", symbol, years)


def get_analyst_estimates(symbol: str, years: int = 3) -> list[dict[str, Any]]:
    result = _get(f"analyst-estimates/{symbol}", {"period": "annual", "limit": years})
    return result if isinstance(result, list) else []


def get_historical_prices(symbol: str) -> list[dict[str, Any]]:
    """Daily closing prices, oldest first. Each entry has 'date' and 'close'."""
    result = _get(f"historical-price-full/{symbol}", {"serietype": "line"})
    history = result.get("historical", []) if isinstance(result, dict) else []
    return sorted(history, key=lambda h: h.get("date", ""))
