"""Growth & profitability scoring for a universe of candidate stocks."""

from dataclasses import dataclass, field

GROWTH_METRICS = ["revenueGrowth", "epsGrowth"]
PROFITABILITY_METRICS = ["netProfitMargin", "grossProfitMargin", "returnOnEquity"]


@dataclass
class StockMetrics:
    symbol: str
    company_name: str
    sector: str
    market_cap: float | None = None
    price: float | None = None
    revenueGrowth: float | None = None
    epsGrowth: float | None = None
    netProfitMargin: float | None = None
    grossProfitMargin: float | None = None
    returnOnEquity: float | None = None
    growth_score: float | None = None
    profitability_score: float | None = None
    composite_score: float | None = None
    missing_fields: list[str] = field(default_factory=list)


def _percentile_ranks(values: list[float | None]) -> list[float | None]:
    """Rank each value against the others in the list, scaled to 0-100.

    None values are left as None. Ties share the average rank of their group.
    """
    present = [(i, v) for i, v in enumerate(values) if v is not None]
    if not present:
        return [None] * len(values)
    if len(present) == 1:
        ranks: list[float | None] = [None] * len(values)
        ranks[present[0][0]] = 50.0
        return ranks

    sorted_present = sorted(present, key=lambda pair: pair[1])
    ranks = [None] * len(values)
    n = len(sorted_present)

    i = 0
    while i < n:
        j = i
        while j + 1 < n and sorted_present[j + 1][1] == sorted_present[i][1]:
            j += 1
        avg_rank_position = (i + j) / 2  # 0-indexed average position of the tie group
        percentile = 100.0 * avg_rank_position / (n - 1) if n > 1 else 50.0
        for k in range(i, j + 1):
            original_index = sorted_present[k][0]
            ranks[original_index] = percentile
        i = j + 1

    return ranks


def score_candidates(candidates: list[StockMetrics]) -> list[StockMetrics]:
    """Compute percentile-rank-based growth, profitability, and composite scores.

    Each metric is ranked relative to the other candidates in this run, so the
    scores are only meaningful within a single screener run over the same universe.
    """
    all_metrics = GROWTH_METRICS + PROFITABILITY_METRICS
    ranks_by_metric = {m: _percentile_ranks([getattr(c, m) for c in candidates]) for m in all_metrics}

    for metric in all_metrics:
        for candidate, rank in zip(candidates, ranks_by_metric[metric]):
            if rank is None:
                candidate.missing_fields.append(metric)

    growth_ranks_by_metric = {m: ranks_by_metric[m] for m in GROWTH_METRICS}
    profitability_ranks_by_metric = {m: ranks_by_metric[m] for m in PROFITABILITY_METRICS}

    for idx, candidate in enumerate(candidates):
        growth_vals = [
            growth_ranks_by_metric[m][idx]
            for m in GROWTH_METRICS
            if growth_ranks_by_metric[m][idx] is not None
        ]
        profitability_vals = [
            profitability_ranks_by_metric[m][idx]
            for m in PROFITABILITY_METRICS
            if profitability_ranks_by_metric[m][idx] is not None
        ]

        candidate.growth_score = round(sum(growth_vals) / len(growth_vals), 1) if growth_vals else None
        candidate.profitability_score = (
            round(sum(profitability_vals) / len(profitability_vals), 1) if profitability_vals else None
        )

        component_scores = [s for s in (candidate.growth_score, candidate.profitability_score) if s is not None]
        candidate.composite_score = round(sum(component_scores) / len(component_scores), 1) if component_scores else None

    return sorted(
        candidates,
        key=lambda c: c.composite_score if c.composite_score is not None else -1,
        reverse=True,
    )
