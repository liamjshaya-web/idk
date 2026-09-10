"""Plain-English explanations for every number on the stock report."""

GLOSSARY = {
    "revenue": (
        "Revenue (sales)",
        "All the money the company brought in from selling stuff, before paying any bills. "
        "Think of it as the total on the cash register. Bigger and growing is good, but revenue alone "
        "doesn't tell you if the company keeps any of it.",
    ),
    "net_income": (
        "Net income (profit)",
        "What's left after the company pays everything: salaries, rent, materials, interest, taxes. "
        "This is the real bottom line. A company can have huge revenue and still lose money.",
    ),
    "net_margin": (
        "Net margin",
        "Out of every dollar of sales, how many cents the company keeps as profit. 20% means it keeps "
        "20 cents of every dollar. Higher is better. Software companies often have high margins; grocery "
        "stores have tiny ones.",
    ),
    "gross_margin": (
        "Gross margin",
        "How much is left after paying only for the direct cost of making the product. If it costs $30 "
        "to build something you sell for $100, gross margin is 70%. It shows how much pricing power a "
        "company has before overhead and taxes.",
    ),
    "eps": (
        "Earnings per share (EPS)",
        "The company's profit divided by the number of shares. It's the slice of profit that belongs to "
        "each single share you own. Growing EPS is one of the main things that pushes a stock price up "
        "over time.",
    ),
    "operating_cash_flow": (
        "Operating cash flow",
        "Actual cash that came in from running the business. Profit on paper can be fudged with accounting "
        "rules; cash is harder to fake. If profit is high but operating cash flow is low, be suspicious.",
    ),
    "free_cash_flow": (
        "Free cash flow",
        "Cash left over after the company pays to keep the business running and growing (new equipment, "
        "buildings, etc.). This is the money it can use to pay dividends, buy back shares, pay down debt, "
        "or save. Many investors think this is the single most important number.",
    ),
    "capex": (
        "Capital expenditures (capex)",
        "Money spent on long-term physical stuff: factories, data centers, equipment. It's an investment in "
        "the future, but heavy capex eats into free cash flow.",
    ),
    "revenue_growth": (
        "Revenue growth",
        "How much faster (or slower) sales are than the year before. 15% means sales grew 15% year over year. "
        "Fast growth is exciting, but check whether profit is growing too.",
    ),
    "net_income_growth": (
        "Profit growth",
        "How much net income changed versus the year before. Big swings are normal here: profit is a "
        "small slice of sales, so a modest change in costs can move it a lot. Look at the trend over "
        "several years, not one number.",
    ),
    "eps_growth": (
        "EPS growth",
        "How much profit-per-share grew compared to the year before. This is often what the stock price "
        "follows most closely over the long run.",
    ),
    "pe_ratio": (
        "P/E ratio (price to earnings)",
        "How many years of current profit you're paying for. A P/E of 25 means you pay $25 for every $1 of "
        "annual profit. Higher means the market expects big growth (or the stock is expensive). Compare it "
        "to similar companies, not across industries. A negative P/E means the company isn't profitable; "
        "a missing one means the data wasn't available.",
    ),
    "peg_ratio": (
        "PEG ratio",
        "The P/E ratio adjusted for growth. Roughly: is the high price justified by fast growth? Under 1 is "
        "often considered cheap for the growth you're getting; over 2 is often considered expensive.",
    ),
    "ps_ratio": (
        "P/S ratio (price to sales)",
        "Market value divided by revenue. Useful when a company isn't profitable yet so P/E doesn't work. "
        "Lower is cheaper.",
    ),
    "market_cap": (
        "Market cap",
        "The total price tag to buy the whole company: share price times number of shares. Tells you if "
        "it's a giant (over $200B), mid-size, or small. Giants are more stable but grow slower.",
    ),
    "total_debt": (
        "Total debt",
        "Money the company owes to banks and bondholders. Some debt is normal. A lot of debt is risky, "
        "especially if profits dip and it still has to make payments.",
    ),
    "cash": (
        "Cash on hand",
        "Money sitting in the bank. A cushion for bad times and fuel for acquisitions. Compare it to debt: "
        "more cash than debt is a strong position.",
    ),
    "net_debt": (
        "Net debt",
        "Debt minus cash. Positive means it owes more than it has. Negative means it has more cash than "
        "debt, which is very safe.",
    ),
    "years_to_repay": (
        "Years to repay debt",
        "Net debt divided by the cash the business generates in a year. Roughly how long it would take "
        "to pay off everything it owes if every dollar of operating cash went to debt. Under 2 years is "
        "comfortable; over 4 is heavy. It's a quick way to judge whether the debt is a nuisance or a threat.",
    ),
    "debt_to_equity": (
        "Debt to equity",
        "How much the company borrowed compared to what shareholders own. Over 1 means more debt than "
        "shareholder money. What's 'normal' varies a lot by industry.",
    ),
    "roe": (
        "Return on equity (ROE)",
        "How much profit the company makes from the money shareholders put in. 15%+ is generally good. "
        "It's a measure of how efficiently management uses your money.",
    ),
    "dividend_yield": (
        "Dividend yield",
        "The cash the company pays you per year just for holding the stock, as a percent of the price. "
        "3% yield on $100 of stock pays you $3 a year. Zero means it reinvests everything instead.",
    ),
    "shares_outstanding": (
        "Shares outstanding",
        "How many slices the company is cut into. If this number keeps going up, your slice is getting "
        "smaller (dilution). If it goes down, the company is buying back shares and your slice grows.",
    ),
    "beta": (
        "Beta",
        "How wildly the stock swings compared to the overall market. 1.0 moves with the market. 2.0 swings "
        "twice as hard both up and down. Under 1 is calmer.",
    ),
    "week_52_range": (
        "52-week range",
        "The lowest and highest price in the past year. Shows where today's price sits: near the high "
        "means momentum, near the low means it's been beaten down (could be a bargain or a warning).",
    ),
    "price_return": (
        "Price return",
        "How much the stock price went up or down over that period, as a percent. Does not include "
        "dividends. Past returns don't predict future ones, but they show the trend.",
    ),
    "analyst_estimates": (
        "Analyst estimates",
        "What Wall Street analysts guess the company's revenue and profit will be in future years. It's an "
        "educated guess, often wrong, but it shows what the market expects. A stock often moves on whether "
        "the company beats or misses these.",
    ),
    "red_flags": (
        "Red flags",
        "Warning signs pulled automatically from the numbers. None of these mean 'don't buy' on their own, "
        "but each one deserves a closer look before you put money in.",
    ),
    "verdict": (
        "How the verdict is decided",
        "Two scores. The business earns points for growing sales, strong margins, real cash generation, a "
        "good return on equity, low debt, and buybacks, and loses points for the opposite. The price earns "
        "points for a reasonable P/E and PEG and loses them for an expensive one or a huge one-year run-up. "
        "The label comes from the two together: a strong business at a fair price is a buy; a strong business "
        "at a high price is 'wait'; a weak business is a pass. It only sees the numbers. It can't see product "
        "quality, competition, management, lawsuits, or news, so treat it as a starting point.",
    ),
}
