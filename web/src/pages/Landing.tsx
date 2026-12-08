import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeftRight, BadgePercent, Bot, Check, Clock, Copy, FileBarChart, FileCheck2, LineChart, ShieldCheck, Undo2 } from "lucide-react";
import { api, startDemo, type Plan } from "../lib/api";
import { Logo } from "../components/Layout";
import { ErrorText } from "../components/ui";

const FEATURES = [
  { icon: ArrowLeftRight, title: "Gateway & bank reconciliation", text: "Import Razorpay, Cashfree, PayU, Paytm, PhonePe or Stripe reports and HDFC, ICICI, SBI, Axis or Kotak statements. Every settlement batch is matched to its bank credit by UTR, settlement ID, or amount and date." },
  { icon: AlertTriangle, title: "Missing settlement detection", text: "A payout that never reached the bank, or arrived short, is flagged with the batch, the UTR and the exact rupee difference." },
  { icon: Copy, title: "Duplicate & refund detection", text: "Customers charged twice for one order, even across gateways, and every refund tied back to the payment it reverses." },
  { icon: BadgePercent, title: "MDR, GST & fee discrepancies", text: "Enter your contracted MDR per gateway and payment method. Any day the gateway deducted more than agreed, plus GST, is flagged as recoverable." },
  { icon: Clock, title: "Delayed settlement alerts", text: "Each gateway's T+N cycle is counted in business days. Settlements that land late are flagged, and overdue ones before month-end." },
  { icon: Undo2, title: "Chargeback & refund tracking", text: "Chargebacks, refunds and failed-but-debited payments are tracked separately from gateway leakage, so you know who owes what." },
  { icon: Bot, title: "AI explanations", text: "Every mismatch comes with a plain-language explanation of what probably happened and what to check next, written from your own transaction records." },
  { icon: FileCheck2, title: "Evidence reports", text: "One click builds the support ticket: transaction IDs, expected and actual amounts, settlement IDs and UTRs, in a printable report and CSV." },
  { icon: LineChart, title: "Recovery dashboard & monthly leakage report", text: "Track every claim from raised to recovered, with follow-up dates, and see leakage by month and by gateway." },
];

export default function Landing() {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/plans") });

  async function demo() {
    setBusy(true); setErr(null);
    try { await startDemo(); location.href = "/"; } catch (e) { setErr(e); setBusy(false); }
  }

  return (
    <div className="bg-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2 text-lg font-semibold text-slate-900"><Logo /> SettleSense</div>
        <div className="flex gap-2">
          <a href="#pricing" className="btn-ghost hidden sm:inline-flex">Pricing</a>
          <Link to="/login" className="btn-ghost">Sign in</Link>
          <Link to="/signup" className="btn-primary">Start free trial</Link>
        </div>
      </header>

      <section className="mx-auto max-w-6xl px-6 pb-16 pt-10 text-center">
        <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">AI payment leakage detection & recovery</span>
        <h1 className="mx-auto mt-5 max-w-3xl text-4xl font-semibold leading-tight tracking-tight text-slate-900 sm:text-5xl">Find every missing rupee. Recover every settlement.</h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-slate-600">SettleSense reconciles your gateway reports against your bank statements, finds missing settlements, overcharged fees, duplicates and delays, and prepares the evidence you need to get the money back.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <button className="btn-primary px-5 py-2.5 text-base" onClick={demo} disabled={busy}>{busy ? "Preparing your demo…" : "Try the live demo"}</button>
          <button className="btn-ghost px-5 py-2.5 text-base" onClick={() => nav("/signup")}>Start 14-day free trial</button>
        </div>
        <div className="mx-auto mt-3 max-w-sm"><ErrorText error={err} /></div>
        <p className="mt-3 text-xs text-slate-400">The demo loads a month of sample data with planted leakage. No signup needed.</p>
      </section>

      <section className="border-y border-slate-100 bg-slate-50 py-16">
        <div className="mx-auto grid max-w-6xl gap-5 px-6 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="card p-5">
              <div className="grid h-9 w-9 place-items-center rounded-lg bg-indigo-50 text-indigo-600"><f.icon size={18} /></div>
              <h3 className="mt-3 font-semibold text-slate-900">{f.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl items-center gap-10 px-6 py-16 lg:grid-cols-2">
        <div>
          <span className="text-sm font-semibold text-indigo-600">AI Recovery Assistant</span>
          <h2 className="mt-2 text-2xl font-semibold text-slate-900">From mismatch to support ticket in one click</h2>
          <p className="mt-3 text-slate-600">Select the exceptions, open a recovery case, and the assistant drafts the email to your gateway: the transaction IDs, the expected and actual amounts, the evidence and a clear explanation. You review it, send it from your own inbox, and track the reply.</p>
          <ul className="mt-5 space-y-2 text-sm text-slate-700">
            {["Every rupee figure in a draft is checked against your records; anything that doesn't match is flagged for review", "Evidence report and CSV attached to every case", "Follow-up reminders until the money is back"].map((t) => <li key={t} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-indigo-600" />{t}</li>)}
          </ul>
        </div>
        <div className="card p-5 font-mono text-xs leading-relaxed text-slate-700">
          <div className="mb-2 flex items-center gap-2 font-sans text-sm font-semibold text-slate-900"><FileBarChart size={16} className="text-indigo-600" /> CASE-0001 · Razorpay – Website</div>
          <div><b>Subject:</b> MDR overcharge of ₹1,073.79 (MID acc_N8xQ2)</div>
          <div className="mt-2">Card payments settled between 20 and 23 Nov were charged 2.5% MDR against the contracted 2.0% (+18% GST).</div>
          <div className="mt-2">pay_6TYAN0T9EWPKF1 · ₹24,999 · charged ₹737.48 · expected ₹589.98</div>
          <div>… more transactions in the attached evidence</div>
          <div className="mt-2">Please reverse ₹1,073.79 and share the corrected settlement.</div>
        </div>
      </section>

      <section className="bg-slate-50 py-12">
        <div className="mx-auto max-w-6xl px-6">
          <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-5">
            <ShieldCheck className="mt-0.5 shrink-0 text-emerald-600" size={22} />
            <div className="text-sm text-slate-600">
              <div className="font-semibold text-slate-900">Read-only by design</div>
              SettleSense works from the CSV and Excel exports you upload. It never asks for banking passwords, never initiates transfers and never holds your funds. AI assists with analysis and case preparation; every discrepancy is computed from, and should be verified against, your source records.
            </div>
          </div>
        </div>
      </section>

      <section className="py-16" id="pricing">
        <div className="mx-auto max-w-6xl px-6">
          <h2 className="text-center text-2xl font-semibold text-slate-900">Pricing that pays for itself</h2>
          <p className="mt-2 text-center text-slate-600">14-day free trial. Prices exclude GST. Yearly billing gets 2 months free.</p>
          <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
            {plans.data?.map((p) => (
              <div key={p.id} className={`card flex flex-col p-6 ${p.id === "professional" ? "ring-2 ring-indigo-600" : ""}`}>
                {p.id === "professional" && <span className="mb-2 w-fit rounded-full bg-indigo-600 px-2 py-0.5 text-xs font-medium text-white">Most popular</span>}
                <h3 className="text-lg font-semibold text-slate-900">{p.name}</h3>
                <p className="text-sm text-slate-500">{p.tagline}</p>
                <div className="mt-4"><span className="text-3xl font-semibold text-slate-900">₹{p.priceMonthly.toLocaleString("en-IN")}{p.id === "enterprise" && "+"}</span><span className="text-slate-500">/month</span></div>
                <ul className="mt-5 flex-1 space-y-2 text-sm text-slate-600">
                  {p.highlights.map((h) => <li key={h} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-indigo-600" />{h}</li>)}
                </ul>
                <Link to="/signup" className={`${p.id === "professional" ? "btn-primary" : "btn-ghost"} mt-6 py-2`}>{p.id === "enterprise" ? "Talk to us" : "Start free trial"}</Link>
              </div>
            ))}
          </div>
          <p className="mt-6 text-center text-sm text-slate-500">Optional guided onboarding, ₹10,000–₹30,000 one-time: we map your statement formats, set up your contracted MDR rates and reconcile your first month with you.</p>
        </div>
      </section>

      <footer className="mx-auto flex max-w-6xl items-center justify-between border-t border-slate-100 px-6 py-8 text-sm text-slate-500">
        <span>© {new Date().getFullYear()} SettleSense</span>
        <span>No card needed for the trial</span>
      </footer>
    </div>
  );
}
