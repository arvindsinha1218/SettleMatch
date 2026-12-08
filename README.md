# SettleSense: AI Payment Leakage Detection & Recovery

**Find every missing rupee. Recover every settlement.**

For businesses that collect through several payment gateways and settle into several bank accounts. Upload gateway reports and bank statements (CSV or Excel). SettleSense reconciles them, finds the money that leaked (missing or short settlements, MDR/GST overcharges, duplicates, delays) and helps you get it back with evidence-backed recovery cases.

> AI assists with analysis and case preparation. Every discrepancy is computed from, and should be verified against, your source records.
> SettleSense is read-only: it works from CSV and Excel exports, never asks for banking passwords, never initiates transfers and never holds customer funds.

## Features

| Feature | What it does |
|---|---|
| Gateway & bank reconciliation | Gateway rows (Razorpay, Cashfree, PayU, Paytm, PhonePe, Stripe, CCAvenue…) are grouped into settlement batches and matched to bank credits (HDFC, ICICI, SBI, Axis, Kotak…) by **settlement UTR**, then **settlement ID**, then **amount + date**, net of fees, GST and refunds. Manual matching with suggestions; manual and confirmed matches are locked. |
| Imports | CSV and `.xlsx` upload with automatic column detection, statement preamble and footer handling, preview and adjustable mapping, and fingerprint dedupe so re-imports never double count. Excel files are converted to CSV in the browser (first sheet). |
| Missing settlements | Overdue batches with no matching credit, raised only once the bank statement covers the due date. The full batch is recoverable. |
| Short / excess settlements | A matched credit that differs from the expected net. Shortfalls are recoverable from the gateway. |
| **MDR, GST & fee discrepancies** | Contracted MDR per gateway and per payment method (card, UPI, netbanking, wallet, EMI) plus GST on fee. Each payment's fee is compared with `amount × MDR × (1 + GST)`; anything above a tolerance (default 5% or ₹0.50) is grouped per gateway per day as recoverable. |
| **Delayed settlement alerts** | Each gateway's T+N cycle is counted in business days (Sundays excluded). Credits that land late are flagged with the number of days late. |
| Duplicates, refunds & chargebacks | Duplicate charges for one order or customer (across gateways) are tracked as owed to the customer. Refunds are linked to their payments; chargebacks and failed-but-settled payments are tracked separately. |
| Money impact on every exception | Each exception carries a `recoverable` amount and who owes it: gateway, customer, chargeback or none. |
| **AI explanations** | "Explain" on any exception: what probably happened, the likely causes and next steps, written from that exception's transactions. |
| **AI Recovery Assistant** | Select exceptions, then **Create recovery case**. The assistant drafts the support ticket for the gateway: transaction IDs, expected vs actual amounts, evidence and explanation. Every ₹ figure in the draft is checked against the source numbers, and anything that doesn't match is flagged for review. |
| **Evidence reports** | Printable / PDF report and CSV for each case: issues, gateway transactions with charged vs expected fees, settlement IDs, UTRs and bank credits. |
| **Recovery tracking** | Case statuses (draft → raised → in progress → recovered / partially recovered / written off), gateway ticket reference, follow-up dates, timeline, and amounts received. Closing a case resolves its exceptions. |
| **Monthly leakage report** | Leakage by month and by type, by gateway, under recovery vs recovered vs written off, and the largest unclaimed items. |
| Dashboard | Leakage found, under recovery, recovered, delayed settlements, match rate, settled vs awaiting, fees, refunds, 30-day collected-vs-settled chart, per-gateway breakdown. |
| Live demo | "Try the live demo" creates a private workspace with a month of sample HDFC, ICICI, Razorpay, Cashfree and PayU data with planted leakage (missing and short settlements, a 2.5% vs 2% MDR overcharge, late payouts, duplicates). |

## Pricing (in `backend/src/lib/plans.ts`)

| Plan | ₹ / month | Includes |
|---|---|---|
| Starter | 2,999 | 1 gateway, 2 banks, 10k txns/month, reconciliation and leakage detection |
| Growth | 6,999 | 3 gateways, 5 banks, 50k txns, fee/delay checks, AI explanations |
| Professional | 14,999 | 10 gateways, 15 banks, 250k txns, recovery cases, AI Recovery Assistant, evidence reports |
| Enterprise | 29,999+ | Unlimited, custom formats and reports |

There is also an optional one-time onboarding fee of ₹10,000–₹30,000. The API enforces plan limits: account counts, monthly transactions, AI (Growth and above) and recovery (Professional and above). Hitting a limit opens an upgrade prompt. New workspaces get a 14-day Professional trial.

## Stack

- **backend/**: Node + Express 5 + TypeScript, Prisma (SQLite locally, Postgres/Neon in production), Zod, `@anthropic-ai/sdk`. The matching engine (`src/services/engine.ts`) is pure and unit-tested.
- **web/**: React 19 + Vite + Tailwind 4 + TanStack Query + Recharts, `read-excel-file` for `.xlsx`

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

Sample files to try the importer: **Import statements → Sample files**.

### Turning on the AI assistant (optional)

Without credentials, explanations and ticket drafts come from built-in templates, and everything else works the same. To use Claude (`claude-opus-5-5`):

```powershell
ant auth login   # or set ANTHROPIC_API_KEY in backend/.env
```

Restart the API afterwards. If Claude Code warns that its own `/login` is expiring or has ended, run `/login` there first; otherwise Claude Code may switch to this sign-in.

- Requests use structured outputs with server-side fallbacks enabled, so a refused request falls back to the default model. Responses that are still refused or invalid fall back to the template.
- `AI_ASSISTANT=templates` forces templates even when credentials exist.
- On an authentication error the API stops calling Claude for 10 minutes and uses templates.
- Only the exception's or case's own transaction rows are sent: amounts, IDs, dates and narrations. Customer emails are not included.

## How detection works

1. **Batching.** Successful payments, refunds, chargebacks and fees are grouped by settlement UTR, else settlement ID, else gateway + payment day.
2. **Reference match** (confidence 100, or 90 with a short/excess exception), then **amount + date match** within the gateway's T+cycle+lag window (75–80).
3. **Delays.** For each match, `businessDaysBetween(lastPayment + T+N business days, creditDate)`.
4. **Missing.** An unmatched batch that is overdue and covered by the bank statement.
5. **Fees.** Section 6 of the engine: per-payment expected fee from the contracted rate, grouped per gateway per day.
6. **Exceptions** are keyed stably, so notes, resolutions and case links survive re-runs. Exceptions linked to a case are never deleted.

Settings (per workspace): amount tolerance, default settlement cycle, bank credit lag window, duplicate window, fee tolerance. Per gateway: MDR (overall and per method), GST on fee, settlement cycle, support email.

## Production notes

- Switch `provider` in `prisma/schema.prisma` to `postgresql` and point `DATABASE_URL` at Neon.
- Set a strong `JWT_SECRET`, `CORS_ORIGIN` to the web origin, and `TRUST_PROXY=1` behind Render or another proxy. Set `ANTHROPIC_API_KEY` on the API service to enable AI.
- Billing is mock-only: `/api/billing/subscribe` activates plans instantly. Wire Razorpay Subscriptions before charging customers.
- Legacy `.xls` files are not read. Users save them as `.xlsx` or CSV.
