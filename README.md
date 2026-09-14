# Tipoff

**The opportunities you qualify for but never hear about — and a business that
earns when you collect them.**

Most people don't miss out because they didn't qualify. They miss out because
they found out on day nine of a seven-day window. Tipoff watches for jobs,
freelance contracts, grants, rebates, open calls and money people are already
owed; matches them to a profile; and surfaces them while there's still time.

The platform earns a share of what members actually collect — so the revenue is
a function of members getting paid, not of members paying to look.

```bash
npm run seed     # 17 opportunities across 30 days, 2 members, real outcomes
npm start        # http://localhost:3000
npm test         # 48 tests
```

No dependencies, no build step. Node 22.5+ only, using the built-in `node:sqlite`.

Seeded logins:

| Login | Password | What to look at |
|---|---|---|
| `mara@tipoff.test` | `password123` | Free plan — has a real missed-opportunity report |
| `dev@tipoff.test` | `password123` | Pro plan — nothing held back |
| `owner@tipoff.test` | `ownerpass1` | Platform revenue dashboard |

---

## The product mechanic

The free tier isn't crippled, it's **delayed**. Free members see everything 72
hours late. Plenty of opportunities close inside that window — and the app shows
members exactly which ones did:

> **What you missed** — 5 opportunities, $17K combined value, closed before your
> 72-hour delay would have shown them.

Every row is a real match against a real deadline, and it's clickable. The
number isn't marketing, it's a query. That page is the entire conversion engine,
and the honesty is the point: on a paid plan it renders empty and says so.

The delay is enforced in SQL against `posted_at`, and going directly to an
opportunity URL before your plan unlocks it returns **402**, not the content.
There's a test for that specifically, because a paywall you can defeat with the
address bar isn't a paywall.

## How the platform makes money

| Stream | Rate | Notes |
|---|---|---|
| **Subscriptions** | $0 / $29 / $99 per month | Buys away the delay. The reliable one. |
| **Success fees** | 4–10% of what a member collects | Only on money actually received. |
| **Placement fees** | 12% of first-year salary | Billed to the **employer**, never the member. |
| **Referrals** | −10% of our fee | A cost that buys member acquisition out of margin. |

### Who pays is a legal question, not a pricing one

This is the part most "get paid when they get paid" ideas get wrong, so it's
enforced in `money.js` rather than left to policy:

- **We never charge a member to find work.** Jobs and gigs are billed to the
  hiring organisation. Charging a work-seeker a fee for finding them work is
  banned or heavily restricted in many jurisdictions — the UK's Employment
  Agencies Act 1973, and a number of US states.
- **We never charge for benefits.** `CATEGORIES.benefit.feeBps` is `0` and a
  test asserts it. Taking a cut of someone's rebate or benefit entitlement is
  predatory and frequently illegal.
- **Finder's fees are capped.** Recovered-money fees cap at $500, inside typical
  US state statutory limits for unclaimed-property finders. Several states also
  require registration.
- **`TIPOFF_SUCCESS_FEES=off`** runs the whole platform on subscriptions alone.
  That's the configuration to launch with in any market you haven't checked.

None of this is legal advice — but the defaults are set so the obvious mistakes
are hard to make by accident.

## What the seed data actually shows

This is worth reading before you commit to the model.

```
Platform revenue      $428.75
MRR                   $29.00
Members collected     $89,740.00
Our share of that     0.5%
```

Members collected $89,740 through the app and the platform earned **$428.75** —
half a percent. The reason is the single most important finding in this build:

**An aggregated job listing earns you nothing.** The $85,000 job placement was
worth a $10,200 fee on paper. But nobody posted that listing on your terms —
it was scraped — so there is no counterparty to invoice. Booking it anyway
would have put $8,884 of uncollectable revenue on your dashboard.

So `successFee()` takes a `posterBillable` flag, and a poster-paid fee with no
poster is waived with a reason rather than recorded. That one change dropped
seeded revenue from $9,312 to $428 — and made the number true.

**What this means for the business:** placement fees require building an
employer side (employers posting directly, accepting terms, getting invoiced) —
that's a second marketplace, not a feature. Until then, realistic revenue is
subscriptions plus member-paid fees on recovered money. Plan accordingly.

## Architecture

```
src/
  money.js       Fee engine. Integer cents, category policy, the delay maths.
  match.js       Scoring, the feed, and the missed-opportunity report.
  db.js          Schema + ledger integrity (node:sqlite).
  store.js       Domain ops. Anything touching money is transactional.
  payments.js    Card collection. Mock by default, Stripe with a key.
  auth.js        scrypt passwords, DB-backed sessions.
  server.js      Routes (node:http).
  views/         Server-rendered HTML, escaped by default.
test/            48 tests: fee engine, matching + ledger, HTTP.
```

### Assessed is not collected

A fee being *owed* and a fee being *paid* are different facts, kept in different
columns. `fees.fee_cents` is what was assessed; `fees.collected_cents` is what
the card actually paid. The admin dashboard shows the gap as **Uncollected**.

Collection happens outside the pipeline transaction on purpose: a declined card
must not roll back a member's recorded win, and a database transaction must
never wait on a network call. A failed charge leaves the fee owed and visible,
with the error attached.

### The ledger

Every fee writes double-entry rows summing to exactly zero, with external
accounts (`member`, `poster`, `subscriber`, `processor`, `bank`) as real
accounts — which is what lets `verifyLedger()` check the entire table for drift
with nothing excluded. It runs on every admin load and on `/healthz`.

Referrer balances are always derived from the ledger, never cached.

### Going live

```bash
STRIPE_SECRET_KEY=sk_live_... npm start
```

One switch. Everything upstream is gateway-agnostic.

## Known gaps

In roughly the order they'd bite:

- **No opportunity ingestion.** The catalogue is seeded and manual. A real
  version needs scrapers/APIs per source, plus dedup — and this is the hardest
  part of the business, not an afterthought.
- **No employer side.** As above: placement-fee revenue doesn't exist until
  employers can post and be invoiced.
- **Self-reported outcomes.** A member marks their own win. Nothing stops them
  not reporting it. Mitigations are subscription-first pricing, or verification
  at the source — but assume leakage.
- **No email or alerts.** "Instant alerts" is sold on the pricing page and not
  built. Either build it or remove the claim before launch.
- **Subscriptions don't renew.** Billed once per calendar month on plan change;
  needs a scheduler or Stripe Billing.
- **No dunning** for failed fee collection, and no rate limiting on login.

## Testing

```bash
npm test
```

- `money.test.js` — fees across every category and value, asserting every cent
  is accounted for; caps; the never-charge rules; and the delay maths.
- `match.test.js` — scoring, the minimum-value filter, the free-tier delay, the
  missed report counting only what the delay actually cost, fee assessment,
  collection, declines, and ledger balance after each.
- `http.test.js` — the paywall (including the direct-URL bypass attempt),
  multi-value form handling, auth boundaries, and output escaping.
