import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, ArrowRight, Banknote, CheckCircle2, Clock, HandCoins, Percent, RefreshCw, TrendingDown, Upload } from "lucide-react";
import { api, EXCEPTION_LABEL, fmtDay, fmtTime, inr, post } from "../lib/api";
import { Empty, PageHeader, Stat } from "../components/ui";

type Dash = {
  lastRun: { createdAt: string; durationMs: number } | null;
  kpis: { matchRate: number; gatewayRows: number; matchedRows: number; collected: number; settled: number; unsettled: number; fees: number; refunds: number; failed: number; failedAmount: number; settlementGap: number; unmatchedBankCredits: number; openExceptions: number; highExceptions: number; delayed: number };
  leakage: { atRisk: number; gateway: number; customer: number; chargeback: number; underRecovery: number; recovered: number; openCases: number; followUpsDue: number };
  exceptionsByType: { type: string; count: number; amount: number; high: number }[];
  daily: { day: string; collected: number; received: number; unsettled: number }[];
  byAccount: { id: string; name: string; provider: string; rows: number; matched: number; collected: number; settled: number; pending: number; fees: number; matchRate: number }[];
  accounts: number;
};

export default function Dashboard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Dash>("/dashboard") });
  const run = useMutation({ mutationFn: () => post("/recon/run"), onSuccess: () => qc.invalidateQueries() });
  const d = q.data;

  if (d && d.kpis.gatewayRows === 0) {
    return (
      <>
        <PageHeader title="Dashboard" />
        <div className="card p-10 text-center">
          <Upload className="mx-auto text-indigo-500" size={32} />
          <h2 className="mt-3 text-lg font-semibold text-slate-900">Let's reconcile your first month</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">Add your bank accounts and payment gateways, then import a bank statement and a gateway settlement report.</p>
          <div className="mt-5 flex justify-center gap-2">
            {d.accounts === 0 ? <Link to="/accounts" className="btn-primary">Add banks & gateways</Link> : <Link to="/imports" className="btn-primary">Import statements</Link>}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={d?.lastRun ? `Last reconciled ${fmtTime(d.lastRun.createdAt)} · ${d.lastRun.durationMs} ms` : "Not reconciled yet"}
        actions={<>
          <Link to="/imports" className="btn-ghost"><Upload size={14} /> Import</Link>
          <button className="btn-primary" onClick={() => run.mutate()} disabled={run.isPending}><RefreshCw size={14} className={run.isPending ? "animate-spin" : ""} /> {run.isPending ? "Reconciling…" : "Re-run matching"}</button>
        </>}
      />
      {d && (
        <>
          <div className="card mb-4 grid gap-4 border-red-100 bg-gradient-to-r from-red-50/60 to-white p-5 md:grid-cols-4">
            <div className="md:col-span-1">
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-red-700"><TrendingDown size={14} /> Leakage found</div>
              <div className="mt-1 text-3xl font-semibold tabular-nums text-red-600">{inr(d.leakage.atRisk)}</div>
              <div className="text-xs text-slate-500">{inr(d.leakage.gateway)} owed by gateways · {inr(d.leakage.customer)} owed to customers</div>
            </div>
            <div>
              <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Under recovery</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-amber-600">{inr(d.leakage.underRecovery)}</div>
              <div className="text-xs text-slate-500">{d.leakage.openCases} open case(s){d.leakage.followUpsDue ? <span className="text-amber-700"> · {d.leakage.followUpsDue} follow-up(s) due</span> : null}</div>
            </div>
            <div>
              <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Recovered</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-emerald-600">{inr(d.leakage.recovered)}</div>
              <div className="text-xs text-slate-500">{d.kpis.delayed} delayed settlement(s)</div>
            </div>
            <div className="flex flex-col justify-center gap-2">
              <Link to="/exceptions?leakage=gateway" className="btn-primary"><HandCoins size={14} /> Recover money owed</Link>
              <Link to="/leakage" className="btn-ghost">Monthly leakage report</Link>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Match rate" value={`${d.kpis.matchRate}%`} hint={`${d.kpis.matchedRows.toLocaleString("en-IN")} of ${d.kpis.gatewayRows.toLocaleString("en-IN")} gateway rows`} icon={<Percent size={16} />} tone={d.kpis.matchRate >= 95 ? "green" : "amber"} />
            <Stat label="Settled to bank" value={inr(d.kpis.settled)} hint={`Collected ${inr(d.kpis.collected)} net of fees`} icon={<CheckCircle2 size={16} />} />
            <Stat label="Awaiting settlement" value={inr(d.kpis.unsettled)} hint="Includes payouts not yet due" icon={<Clock size={16} />} tone="amber" />
            <Stat label="Open exceptions" value={d.kpis.openExceptions} hint={<span className="text-red-600">{d.kpis.highExceptions} high severity</span>} icon={<AlertTriangle size={16} />} tone={d.kpis.highExceptions ? "red" : "slate"} />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Gateway fees + GST" value={inr(d.kpis.fees)} icon={<Banknote size={16} />} />
            <Stat label="Refunds" value={inr(d.kpis.refunds)} />
            <Stat label="Failed payments" value={d.kpis.failed} hint={inr(d.kpis.failedAmount)} />
            <Stat label="Short settlements" value={inr(Math.abs(d.kpis.settlementGap))} tone={d.kpis.settlementGap < 0 ? "red" : "slate"} hint={`${d.kpis.unmatchedBankCredits} unmatched bank credit(s)`} />
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <div className="card p-5 xl:col-span-2">
              <h2 className="font-semibold text-slate-900">Collected vs settled, last 30 days</h2>
              <p className="text-xs text-slate-500">Collected = gateway net by payment date · Settled = matched bank credits by credit date</p>
              <div className="mt-4 h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={d.daily} margin={{ left: 8, right: 8 }}>
                    <defs>
                      <linearGradient id="gc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6366f1" stopOpacity={0.25} /><stop offset="1" stopColor="#6366f1" stopOpacity={0} /></linearGradient>
                      <linearGradient id="gr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#10b981" stopOpacity={0.25} /><stop offset="1" stopColor="#10b981" stopOpacity={0} /></linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="day" tickFormatter={(v) => fmtDay(v)} tick={{ fontSize: 11, fill: "#64748b" }} interval={4} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} tick={{ fontSize: 11, fill: "#64748b" }} width={48} />
                    <Tooltip formatter={(v) => inr(Number(v))} labelFormatter={(l) => fmtDay(String(l))} />
                    <Area type="monotone" dataKey="collected" name="Collected" stroke="#6366f1" fill="url(#gc)" strokeWidth={2} />
                    <Area type="monotone" dataKey="received" name="Settled" stroke="#10b981" fill="url(#gr)" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="card p-5">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-slate-900">Open exceptions</h2>
                <Link to="/exceptions" className="text-xs font-medium text-indigo-600 hover:underline">View all</Link>
              </div>
              {d.exceptionsByType.length === 0 ? <Empty>Nothing to review 🎉</Empty> : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {d.exceptionsByType.sort((a, b) => b.high - a.high || b.amount - a.amount).map((e) => (
                    <li key={e.type}>
                      <Link to={`/exceptions?type=${e.type}`} className="flex items-center justify-between gap-3 py-2.5 hover:bg-slate-50">
                        <div>
                          <div className="text-sm font-medium text-slate-800">{EXCEPTION_LABEL[e.type] ?? e.type}</div>
                          <div className="text-xs text-slate-500">{e.count} open{e.high ? <span className="text-red-600"> · {e.high} high</span> : null}</div>
                        </div>
                        <div className="flex items-center gap-2 text-sm font-medium tabular-nums text-slate-700">{inr(e.amount)} <ArrowRight size={14} className="text-slate-400" /></div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="card mt-6 overflow-x-auto">
            <div className="px-5 pt-4"><h2 className="font-semibold text-slate-900">By gateway</h2></div>
            <table className="mt-2 w-full">
              <thead className="border-b border-slate-100"><tr><th className="th">Gateway</th><th className="th text-right">Transactions</th><th className="th text-right">Collected (net)</th><th className="th text-right">Fees</th><th className="th text-right">Settled</th><th className="th text-right">Pending</th><th className="th w-48">Matched</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {d.byAccount.map((a) => (
                  <tr key={a.id}>
                    <td className="td font-medium text-slate-800">{a.name}</td>
                    <td className="td text-right tabular-nums">{a.rows.toLocaleString("en-IN")}</td>
                    <td className="td text-right tabular-nums">{inr(a.collected)}</td>
                    <td className="td text-right tabular-nums text-slate-500">{inr(a.fees)}</td>
                    <td className="td text-right tabular-nums">{inr(a.settled)}</td>
                    <td className="td text-right tabular-nums text-amber-700">{inr(a.pending)}</td>
                    <td className="td">
                      <div className="flex items-center gap-2"><div className="h-1.5 flex-1 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-indigo-500" style={{ width: `${a.matchRate}%` }} /></div><span className="w-12 text-right text-xs tabular-nums text-slate-600">{a.matchRate}%</span></div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
