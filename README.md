# Ninety

**A creator marketplace that earns when its creators earn.**

Creators upload digital products and sell them. Ninety handles checkout, file
delivery, balances and payouts — and keeps a percentage of every sale. The
platform's revenue is a function of its creators' revenue, so growth compounds
without the platform producing anything itself.

The name is the promise: creators keep 90% on the free plan, and more than that
as they grow.

```bash
npm run seed     # fill the database with demo creators, products and sales
npm start        # http://localhost:3000
npm test         # 43 tests
```

No dependencies. No build step. Node 22.5+ only, using the built-in
`node:sqlite`.

Seeded logins — owner `owner@ninety.test` / `ownerpass1`, creator
`mara@ninety.test` / `password123`. Payments run in test mode: any 16 digits
succeed, anything ending `0002` declines.

---

## How the platform makes money

Four streams, deliberately layered so they reinforce each other.

| Stream | Rate | Why it exists |
|---|---|---|
| **Take rate on sales** | 10% / 5% / 2% by plan | The base. Scales directly with creator success. |
| **Plan subscriptions** | $0 / $19 / $99 per month | Creators buy their take rate down. You trade margin for predictable MRR. |
| **Withdrawal fees** | $0.50 per payout | Small, but it covers transfer costs instead of eating margin. |
| **Referral program** | −10% of platform fee | A *cost*, not revenue: it buys creator acquisition out of margin rather than cash. |

The plan ladder is the important part. A creator doing $380/month is better off
paying $19 to halve their take rate — so they upgrade, and you collect
subscription revenue *plus* a smaller slice of a larger volume. The pricing page
does this arithmetic for them live, with the same code the server bills with.

### The split, concretely

A $49 sale from a free-plan creator:

```
Buyer pays                                    $49.00
  Card processing (2.9% + $0.30, at cost)     −$1.72
  Ninety fee (10% of net)                     −$4.73
Creator receives                              $42.55
```

Two deliberate choices:

1. **Processing is passed through at cost.** Marking it up and calling it a
   platform fee is the standard trick; it is also the thing creators discover
   and resent. The margin is in the take rate, where it is legible.
2. **The fee is charged on net, not gross.** The creator does not pay our
   percentage on money the card network already took. Measured across price
   points this costs 3% of fee revenue on a $500 sale rising to 6% on a $10 one
   — and it removes the most common support complaint on platforms like this.

### What the model actually yields

From the seeded data — 64 sales, 3 creators, $3,665 GMV:

- Platform revenue **$300.97** — $182.97 take rate, $118 subscriptions
- Effective take **8.2%** of GMV
- MRR **$118** from 2 paying creators

Note the shape: a $129 sale from a Scale creator nets $2.50, while a $49 sale
from a free creator nets $4.26. Per *sale*, free creators are more profitable.
Scale creators are more profitable per *month*, and they are the ones who stay.
Both matter; the ladder is what converts one into the other.

---

## Architecture

```
src/
  money.js            Revenue engine. Integer cents, no floats, provable invariants.
  db.js               Schema + ledger integrity check (node:sqlite).
  store.js            Domain ops. Everything touching money is transactional.
  auth.js             scrypt passwords, DB-backed sessions.
  server.js           HTTP server and routes (node:http).
  payments/
    index.js          Gateway selection — one switch.
    mock.js           Test gateway, works offline.
    stripe.js         Stripe Connect, written against the REST API directly.
  views/              Server-rendered HTML, escaped by default.
test/                 43 tests across money, ledger, and HTTP.
```

### The ledger is the point

Money lives in two places that must always agree: `orders` records what happened
in a sale, `ledger` records where every cent went. Every sale writes a set of
double-entry rows that sum to **exactly zero**:

```
buyer      −4900     the charge
processor   +172     card processing
creator    +4255     their earnings
platform    +473     the take rate
```

External accounts (`buyer`, `processor`, `bank`, `subscriber`) are real ledger
accounts, not omissions — that is what makes the whole table sum to zero, so
`verifyLedger()` can check for drift with nothing excluded. It runs on every
admin page load and on `/healthz`.

This caught a genuine bug during development: subscription charges credited the
platform with no counter-entry, creating $19 out of nothing on every upgrade.
Payouts had the same hole. Both are now balanced and covered by tests.

Creator balances are **always** computed from the ledger, never cached in a
column. A cached balance is a balance that can silently disagree with the books.

### Going live with real payments

```bash
STRIPE_SECRET_KEY=sk_live_... npm start
```

That single switch moves the platform from the mock gateway to Stripe Connect.
Nothing else in the codebase changes — the ledger, the splits and the dashboards
are gateway-agnostic by construction.

Before real money moves you still need to:

1. Create a Stripe platform account and enable **Connect**.
2. Run creators through **Express onboarding** to collect their payout details,
   and store the returned `acct_...` id in `users.payout_handle`.
3. Add webhook handling for `charge.refunded` and `charge.dispute.created` so
   chargebacks reverse in the ledger the way `refundOrder()` already does.

The charge path sends Stripe the `application_fee_amount` computed by
`splitSale()` — the same function that writes the ledger — so Stripe and the
books cannot disagree about the split.

---

## Known gaps

Honest list of what is *not* built, roughly in the order it would matter:

- **Email.** Receipts and download links are shown on screen, never sent. Wire
  up any SMTP or API provider in the `/p/:id/buy` handler.
- **Chargebacks.** Refunds are implemented and reverse correctly; disputes
  initiated at Stripe are not yet ingested.
- **Recurring subscription billing.** Plan fees are charged once per calendar
  month when a creator changes plan. A real cron (or Stripe Billing) should
  drive renewals.
- **Tax.** No VAT/sales-tax handling. For digital goods sold into the EU or UK
  this is a legal requirement, not a nicety — look at Stripe Tax or a
  merchant-of-record before selling internationally.
- **File storage.** Uploads go to local disk. Move to object storage before
  running more than one instance.
- **Rate limiting** on login and checkout.

## Testing

```bash
npm test
```

- `money.test.js` — the split is exercised across every price from $1 to $200 in
  7¢ steps, on every plan, with and without referrals, asserting the invariant
  holds on each. Plus large amounts up to $100,000.
- `ledger.test.js` — sales, referrals, plan upgrades, payouts and refunds
  against a real throwaway database, checking balance integrity after each.
- `http.test.js` — the full buy-and-download path, auth boundaries (a creator
  cannot read another's product or the admin dashboard), declined cards, and
  output escaping.
