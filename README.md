# SettleMatch — Payment Reconciliation SaaS

For businesses collecting through several payment gateways and settling into several bank accounts. Import bank statements and gateway reports, and SettleMatch matches every settlement and flags what doesn't add up.

| Feature | What it does |
|---|---|
| Banks & gateways | Add bank accounts and gateway merchant accounts (Razorpay, Cashfree, PayU, Paytm, PhonePe, Stripe, CCAvenue…), each linked to the bank account it settles into. |
| Import | CSV upload with automatic column detection for Indian bank statements (HDFC, ICICI, SBI, Axis, Kotak… including preamble/footer rows, `dd/mm/yy`, `04-Dec-2026`, `1,234.00 Cr`) and gateway reports. Preview, adjustable column mapping, and fingerprint dedupe so re-importing a file never double counts. |
| Auto-matching | Gateway rows are grouped into settlement batches and matched to bank credits by **settlement UTR** (narration search), then **settlement ID**, then **amount + date** (net of fees, GST and refunds, within a configurable tolerance and T+N window). |
| Missing settlements | A batch that is overdue *and* covered by an imported bank statement, but has no matching credit. |
| Short / excess settlements | A UTR match where the credited amount differs from the expected net. |
| Duplicate payments | Several successful payments for one order, or the same customer + amount within N minutes (across gateways). Duplicates that were refunded are downgraded to low severity. |
| Refunds & chargebacks | Every refund is linked to its original payment. Refunds larger than the payment, or with no original payment, are flagged. |
| Failed transactions | Failed payments that were never retried, plus failed payments that still carry a settlement UTR ("failed but settled"). |
| Unmatched bank credits | Gateway-looking credits in the bank that no imported report explains. These can be matched manually. |
| Settlements | Matched batches with expected vs received amounts, a drill-down of every payment/refund/fee, confirm/unmatch, and **manual matching** with closest-batch suggestions. |
| Exceptions | Filter by type, severity and status. Resolve or ignore in bulk with notes. Notes and status survive re-runs. |
| Reports | Per-gateway and per-bank summary for any period (gross, refunds, fees, net, settled, unsettled, match rate), printable / PDF, plus CSV exports of transactions, settlements and exceptions. |
| Dashboard | Match rate, settled vs awaiting, fees, refunds, failed payments, short settlements, 30-day collected-vs-settled chart, exceptions by type, per-gateway breakdown. |
| Live demo | "Try the live demo" creates a private workspace with a month of sample HDFC, ICICI, Razorpay, Cashfree and PayU data containing planted issues. It is deleted after 3 days. |
| Plans | Starter ₹4,999 / Growth ₹14,999 / Enterprise ₹30,000 per month, with account and monthly-transaction limits, a 14-day trial, and mock checkout. |

## Stack

- **backend/**: Node + Express 5 + TypeScript, Prisma (SQLite locally, Postgres/Neon in production), Zod. The matching engine (`src/services/engine.ts`) is pure and unit-tested.
- **web/**: React 19 + Vite + Tailwind 4 + TanStack Query + Recharts

## Run locally

```powershell
cd backend
copy .env.example .env
npm install
npm run setup      # creates the SQLite DB and loads a month of sample data
npm run dev        # http://localhost:4500
```

```powershell
cd web
npm install
npm run dev        # http://localhost:5220
```

Seed login: `owner@settlematch.dev` / `Owner@12345` (pre-filled on the dev login page). `npm run db:seed` resets it.

Tests: `cd backend && npm test`

Sample CSVs to try the importer: **Import statements → Sample files**.

## How matching works

1. **Batching.** Successful gateway payments, refunds, chargebacks and fees are grouped by settlement UTR, else by settlement ID, else by gateway + payment day. Each row contributes its net amount (payments add `amount − fee − GST`; refunds subtract).
2. **Reference match.** A batch with a UTR or settlement ID is matched to a bank credit in its settlement account whose UTR / narration / reference contains it (confidence 100, or 90 with an amount-mismatch exception).
3. **Amount + date match.** Otherwise, a credit within ±tolerance of the batch net, dated between the last payment and T + cycle + lag window. Credits naming a gateway are preferred (confidence 75–80).
4. **Exceptions.** Everything left over becomes an exception, keyed stably so resolutions persist.
5. **Manual and confirmed matches are locked.** Re-runs never touch them.

Settings (per workspace): amount tolerance, settlement cycle (T+N), bank credit lag window, duplicate window.

## Production notes

- Switch `provider` in `prisma/schema.prisma` to `postgresql` and point `DATABASE_URL` at Neon.
- Set a strong `JWT_SECRET`, `CORS_ORIGIN` to the web origin, and `TRUST_PROXY=1` behind Render/other proxies.
- Billing is mock-only: `/api/billing/subscribe` activates plans instantly. Wire Razorpay Subscriptions before charging customers.
- Excel (`.xlsx`) uploads are not parsed. Users save them as CSV.
