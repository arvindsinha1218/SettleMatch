import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Printer } from "lucide-react";
import { api, EXCEPTION_LABEL, fmtDate, inr, isoDay, LEAKAGE_LABEL } from "../lib/api";
import { Empty, PageHeader, Stat } from "../components/ui";

type Month = { month: string; detected: number; gateway: number; customer: number; chargeback: number; underRecovery: number; recovered: number; writtenOff: number; unclaimed: number; items: number; byType: Record<string, number> };
type Resp = {
  totals: Omit<Month, "month" | "byType">;
  months: Month[];
  byGateway: { name: string; detected: number; items: number }[];
  topUnclaimed: { id: string; type: string; title: string; recoverable: number; leakage: string; date: string | null }[];
};
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
const sixMonthsAgo = () => { const d = new Date(); d.setMonth(d.getMonth() - 5, 1); return isoDay(d); };

export default function Leakage() {
  const [from, setFrom] = useState(sixMonthsAgo());
  const [to, setTo] = useState(isoDay(new Date()));
  const q = useQuery({ queryKey: ["leakage", from, to], queryFn: () => api<Resp>(`/leakage?${new URLSearchParams({ from, to })}`) });
  const d = q.data;
  const types = d ? [...new Set(d.months.flatMap((m) => Object.keys(m.byType)))] : [];

  return (
    <>
      <PageHeader title="Monthly leakage report" subtitle="Money that left your books without reaching your bank, by the month it happened, and how much of it you got back."
        actions={<>
          <input type="date" className="input w-auto no-print" value={from} onChange={(e) => setFrom(e.target.value)} />
          <input type="date" className="input w-auto no-print" value={to} onChange={(e) => setTo(e.target.value)} />
          <button className="btn-ghost no-print" onClick={() => window.print()}><Printer size={14} /> Print</button>
        </>} />
      {d && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Leakage detected" value={inr(d.totals.detected)} hint={`${d.totals.items} item(s)`} tone={d.totals.detected ? "red" : "slate"} />
            <Stat label="Owed by gateways" value={inr(d.totals.gateway)} hint="Missing, short, overcharged" />
            <Stat label="Under recovery" value={inr(d.totals.underRecovery)} hint={`${inr(d.totals.unclaimed)} not yet claimed`} tone="amber" />
            <Stat label="Recovered" value={inr(d.totals.recovered)} hint={d.totals.gateway ? `${Math.round((d.totals.recovered / d.totals.gateway) * 100)}% of gateway leakage` : undefined} tone="green" />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Owed to customers" value={inr(d.totals.customer)} hint="Duplicate charges to refund" />
            <Stat label="Chargebacks" value={inr(d.totals.chargeback)} />
            <Stat label="Written off" value={inr(d.totals.writtenOff)} />
            <Stat label="Months covered" value={d.months.length} />
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <div className="card p-5 xl:col-span-2">
              <h2 className="font-semibold text-slate-900">Leakage vs recovered, by month</h2>
              {d.months.length === 0 ? <Empty>No leakage in this period 🎉</Empty> : (
                <div className="mt-4 h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={d.months} margin={{ left: 8, right: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 11, fill: "#64748b" }} />
                      <YAxis tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} tick={{ fontSize: 11, fill: "#64748b" }} width={52} />
                      <Tooltip formatter={(v) => inr(Number(v), true)} labelFormatter={(l) => monthLabel(String(l))} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="gateway" name="Owed by gateway" fill="#ef4444" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="customer" name="Owed to customers" fill="#f59e0b" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="recovered" name="Recovered" fill="#10b981" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
            <div className="card p-5">
              <h2 className="font-semibold text-slate-900">By gateway</h2>
              {d.byGateway.length === 0 ? <Empty>Nothing detected</Empty> : (
                <ul className="mt-3 space-y-3">
                  {d.byGateway.map((g) => (
                    <li key={g.name}>
                      <div className="flex justify-between text-sm"><span className="font-medium text-slate-800">{g.name}</span><span className="tabular-nums">{inr(g.detected, true)}</span></div>
                      <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-red-500" style={{ width: `${(g.detected / Math.max(...d.byGateway.map((x) => x.detected))) * 100}%` }} /></div>
                      <div className="mt-0.5 text-xs text-slate-400">{g.items} item(s)</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="card mt-6 overflow-x-auto">
            <div className="px-5 pt-4"><h2 className="font-semibold text-slate-900">Month by month</h2></div>
            <table className="mt-2 w-full">
              <thead className="border-b border-slate-100"><tr>
                <th className="th">Month</th>{types.map((t) => <th key={t} className="th text-right">{EXCEPTION_LABEL[t] ?? t}</th>)}
                <th className="th text-right">Detected</th><th className="th text-right">Under recovery</th><th className="th text-right">Recovered</th><th className="th text-right">Unclaimed</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {d.months.map((m) => (
                  <tr key={m.month}>
                    <td className="td font-medium">{monthLabel(m.month)}</td>
                    {types.map((t) => <td key={t} className="td text-right tabular-nums text-slate-600">{m.byType[t] ? inr(m.byType[t], true) : "—"}</td>)}
                    <td className="td text-right font-medium tabular-nums">{inr(m.detected, true)}</td>
                    <td className="td text-right tabular-nums text-amber-700">{inr(m.underRecovery, true)}</td>
                    <td className="td text-right tabular-nums text-emerald-700">{inr(m.recovered, true)}</td>
                    <td className="td text-right tabular-nums">{inr(m.unclaimed, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card mt-6 overflow-x-auto">
            <div className="flex items-center justify-between px-5 pt-4">
              <h2 className="font-semibold text-slate-900">Largest unclaimed items</h2>
              <Link to="/exceptions?leakage=gateway" className="no-print text-xs font-medium text-indigo-600 hover:underline">Open a case</Link>
            </div>
            {d.topUnclaimed.length === 0 ? <Empty>Every recoverable item is in a case.</Empty> : (
              <table className="mt-2 w-full">
                <thead className="border-b border-slate-100"><tr><th className="th">Date</th><th className="th">Issue</th><th className="th">Owed</th><th className="th text-right">Amount</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {d.topUnclaimed.map((e) => (
                    <tr key={e.id}>
                      <td className="td whitespace-nowrap text-xs">{fmtDate(e.date)}</td>
                      <td className="td"><div className="text-xs uppercase tracking-wide text-slate-400">{EXCEPTION_LABEL[e.type] ?? e.type}</div><div className="text-sm">{e.title}</div></td>
                      <td className="td text-xs">{LEAKAGE_LABEL[e.leakage]}</td>
                      <td className="td text-right font-medium tabular-nums">{inr(e.recoverable, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <p className="mt-4 text-xs text-slate-400">Amounts are computed from your imported gateway reports and bank statements. Recovery is attributed to the month the money leaked.</p>
        </>
      )}
    </>
  );
}
