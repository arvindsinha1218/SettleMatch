import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeftRight, Check, Copy, FileBarChart, RotateCcw, Upload, XCircle } from "lucide-react";
import { api, startDemo, type Plan } from "../lib/api";
import { Logo } from "../components/Layout";
import { ErrorText } from "../components/ui";

const FEATURES = [
  { icon: Upload, title: "Import bank statements & gateway reports", text: "Drop CSV exports from HDFC, ICICI, SBI, Axis, Kotak and Razorpay, Cashfree, PayU, Paytm, PhonePe or Stripe. Columns are detected automatically and re-imports never double count." },
  { icon: ArrowLeftRight, title: "Automatic matching", text: "Gateway payments are grouped into settlement batches and matched to bank credits by UTR, settlement ID, or amount and date, net of fees, GST and refunds." },
  { icon: AlertTriangle, title: "Missing settlements", text: "Know the day a payout is late or short. Get the batch, the UTR and the exact rupee difference instead of finding it at month-end." },
  { icon: Copy, title: "Duplicate payments", text: "Catch customers charged twice for one order, even across two different gateways, before they raise a chargeback." },
  { icon: RotateCcw, title: "Refunds & failed transactions", text: "Every refund is tied to its original payment. Failed payments that were never retried, or that still appear in a settlement, are flagged." },
  { icon: FileBarChart, title: "Reconciliation reports", text: "Per-account summaries, settlement registers and exception lists for any period, exported to CSV for your CA or ERP." },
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
        <div className="flex items-center gap-2 text-lg font-semibold text-slate-900"><Logo /> SettleMatch</div>
        <div className="flex gap-2">
          <Link to="/login" className="btn-ghost">Sign in</Link>
          <Link to="/signup" className="btn-primary">Start free trial</Link>
        </div>
      </header>

      <section className="mx-auto max-w-6xl px-6 pb-16 pt-10 text-center">
        <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">For businesses on multiple payment gateways and bank accounts</span>
        <h1 className="mx-auto mt-5 max-w-3xl text-4xl font-semibold leading-tight tracking-tight text-slate-900 sm:text-5xl">Know every rupee your gateways owe you. Reconciled every day.</h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-slate-600">Import your bank statements and gateway reports. SettleMatch matches every settlement, then flags missing payouts, short settlements, duplicate charges, refunds and failed payments.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <button className="btn-primary px-5 py-2.5 text-base" onClick={demo} disabled={busy}>{busy ? "Preparing your demo…" : "Try the live demo"}</button>
          <button className="btn-ghost px-5 py-2.5 text-base" onClick={() => nav("/signup")}>Start 14-day free trial</button>
        </div>
        <div className="mx-auto mt-3 max-w-sm"><ErrorText error={err} /></div>
        <p className="mt-3 text-xs text-slate-400">The demo loads a month of sample data with planted issues. No signup needed.</p>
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

      <section className="mx-auto max-w-6xl px-6 py-16">
        <h2 className="text-center text-2xl font-semibold text-slate-900">How it works</h2>
        <div className="mt-8 grid gap-6 md:grid-cols-4">
          {[["1", "Add accounts", "Your bank accounts, and each gateway with the bank account it settles into."], ["2", "Import", "Upload the bank statement and gateway settlement reports (CSV)."], ["3", "Auto-match", "Batches are matched to bank credits in seconds: UTR first, then amount and date."], ["4", "Resolve", "Work through exceptions, add notes, export the report."]].map(([n, t, d]) => (
            <div key={n}>
              <div className="grid h-8 w-8 place-items-center rounded-full bg-indigo-600 text-sm font-semibold text-white">{n}</div>
              <h3 className="mt-3 font-semibold text-slate-900">{t}</h3>
              <p className="mt-1 text-sm text-slate-600">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-slate-50 py-16" id="pricing">
        <div className="mx-auto max-w-6xl px-6">
          <h2 className="text-center text-2xl font-semibold text-slate-900">Simple monthly pricing</h2>
          <p className="mt-2 text-center text-slate-600">14-day free trial on Growth. Plans exclude GST. Yearly billing gets 2 months free.</p>
          <div className="mt-8 grid gap-5 md:grid-cols-3">
            {plans.data?.map((p) => (
              <div key={p.id} className={`card flex flex-col p-6 ${p.id === "growth" ? "ring-2 ring-indigo-600" : ""}`}>
                {p.id === "growth" && <span className="mb-2 w-fit rounded-full bg-indigo-600 px-2 py-0.5 text-xs font-medium text-white">Most popular</span>}
                <h3 className="text-lg font-semibold text-slate-900">{p.name}</h3>
                <p className="text-sm text-slate-500">{p.tagline}</p>
                <div className="mt-4"><span className="text-3xl font-semibold text-slate-900">₹{p.priceMonthly.toLocaleString("en-IN")}</span><span className="text-slate-500">/month</span></div>
                <ul className="mt-5 flex-1 space-y-2 text-sm text-slate-600">
                  {p.highlights.map((h) => <li key={h} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-indigo-600" />{h}</li>)}
                </ul>
                <Link to="/signup" className={`${p.id === "growth" ? "btn-primary" : "btn-ghost"} mt-6 py-2`}>Start free trial</Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="mx-auto flex max-w-6xl items-center justify-between px-6 py-8 text-sm text-slate-500">
        <span>© {new Date().getFullYear()} SettleMatch</span>
        <span className="flex items-center gap-1"><XCircle size={14} /> No card needed for the trial</span>
      </footer>
    </div>
  );
}
