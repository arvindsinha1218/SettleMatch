import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { api, fmtDate, post, type Plan } from "../lib/api";
import { ErrorText, PageHeader } from "../components/ui";

type B = { plan: Plan; status: string; currentPeriodEnd: string | null; isDemo: boolean; usage: { gateways: number; banks: number; txnsThisMonth: number } };

export default function Billing() {
  const qc = useQueryClient();
  const [cycle, setCycle] = useState<"monthly" | "yearly">("monthly");
  const b = useQuery({ queryKey: ["billing"], queryFn: () => api<B>("/billing") });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/plans") });
  const sub = useMutation({ mutationFn: (plan: string) => post("/billing/subscribe", { plan, cycle }), onSuccess: () => qc.invalidateQueries() });
  const d = b.data;
  const bar = (used: number, max: number | null) => max ? Math.min(100, (used / max) * 100) : 4;

  return (
    <>
      <PageHeader title="Billing & plan" />
      {d && (
        <div className="card mb-6 grid gap-6 p-5 md:grid-cols-3">
          <div>
            <div className="text-xs uppercase tracking-wide text-slate-500">Current plan</div>
            <div className="mt-1 text-lg font-semibold">{d.plan.name} <span className="text-sm font-normal capitalize text-slate-500">· {d.status}</span></div>
            <div className="text-xs text-slate-500">{d.status === "trialing" ? "Trial ends" : "Renews"} {fmtDate(d.currentPeriodEnd)}</div>
          </div>
          <div>
            <div className="flex justify-between text-xs text-slate-500"><span>Gateways</span><span>{d.usage.gateways} / {d.plan.gateways ?? "∞"}</span></div>
            <div className="mt-1.5 h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-indigo-500" style={{ width: `${bar(d.usage.gateways, d.plan.gateways)}%` }} /></div>
            <div className="mt-3 flex justify-between text-xs text-slate-500"><span>Bank accounts</span><span>{d.usage.banks} / {d.plan.banks ?? "∞"}</span></div>
            <div className="mt-1.5 h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-indigo-500" style={{ width: `${bar(d.usage.banks, d.plan.banks)}%` }} /></div>
          </div>
          <div>
            <div className="flex justify-between text-xs text-slate-500"><span>Transactions this month</span><span>{d.usage.txnsThisMonth.toLocaleString("en-IN")} / {d.plan.txnsPerMonth?.toLocaleString("en-IN") ?? "∞"}</span></div>
            <div className="mt-1.5 h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-indigo-500" style={{ width: `${bar(d.usage.txnsThisMonth, d.plan.txnsPerMonth)}%` }} /></div>
          </div>
        </div>
      )}
      <div className="mb-4 inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
        {(["monthly", "yearly"] as const).map((c) => <button key={c} onClick={() => setCycle(c)} className={`rounded-md px-3 py-1 text-sm capitalize ${cycle === c ? "bg-indigo-600 text-white" : "text-slate-600"}`}>{c}{c === "yearly" && " · 2 months free"}</button>)}
      </div>
      <ErrorText error={sub.error} />
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        {plans.data?.map((p) => {
          const current = d?.plan.id === p.id && d.status === "active";
          return (
            <div key={p.id} className={`card flex flex-col p-6 ${d?.plan.id === p.id ? "ring-2 ring-indigo-600" : ""}`}>
              <h3 className="text-lg font-semibold">{p.name}</h3>
              <p className="text-sm text-slate-500">{p.tagline}</p>
              <div className="mt-4"><span className="text-3xl font-semibold">₹{(cycle === "monthly" ? p.priceMonthly : p.priceYearly).toLocaleString("en-IN")}{p.id === "enterprise" && "+"}</span><span className="text-slate-500">/{cycle === "monthly" ? "month" : "year"}</span></div>
              <div className="text-xs text-slate-400">+ 18% GST</div>
              <ul className="mt-5 flex-1 space-y-2 text-sm text-slate-600">{p.highlights.map((h) => <li key={h} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-indigo-600" />{h}</li>)}</ul>
              <button className={`${current ? "btn-ghost" : "btn-primary"} mt-6 py-2`} disabled={current || sub.isPending || d?.isDemo} onClick={() => sub.mutate(p.id)}>{current ? "Current plan" : d?.isDemo ? "Not available in demo" : `Choose ${p.name}`}</button>
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-sm text-slate-500">Guided onboarding is available as a one-time ₹10,000–₹30,000 service: statement format mapping, MDR contract setup and a first-month reconciliation with our team.</p>
      <p className="mt-2 text-xs text-slate-400">Checkout runs in mock mode locally and activates instantly. Connect Razorpay Subscriptions for live billing (see README).</p>
    </>
  );
}
