import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Printer } from "lucide-react";
import { api, download, EXCEPTION_LABEL, fmtDate, fmtTime, inr, isoDay } from "../lib/api";
import { Badge, PageHeader } from "../components/ui";

type Summary = {
  org: string; from: string; to: string; generatedAt: string;
  perAccount: any[];
  byType: { type: string; open: number; resolved: number; ignored: number; amount: number }[];
  exceptions: { id: string; type: string; severity: string; status: string; amount: number; title: string; note: string | null; transaction: { date: string; account: { name: string } } | null }[];
};

const presets = () => {
  const t = new Date();
  const y = new Date(t.getTime() - 86_400_000);
  return [
    ["Last 30 days", isoDay(new Date(t.getTime() - 30 * 86_400_000)), isoDay(t)],
    ["This month", isoDay(new Date(t.getFullYear(), t.getMonth(), 1)), isoDay(t)],
    ["Last month", isoDay(new Date(t.getFullYear(), t.getMonth() - 1, 1)), isoDay(new Date(t.getFullYear(), t.getMonth(), 0))],
    ["Yesterday", isoDay(y), isoDay(y)],
  ] as const;
};

export default function Reports() {
  const p = presets();
  const [range, setRange] = useState({ from: p[0][1], to: p[0][2] });
  const qs = new URLSearchParams(range).toString();
  const q = useQuery({ queryKey: ["report", range], queryFn: () => api<Summary>(`/reports/summary?${qs}`) });
  const d = q.data;
  const gw = d?.perAccount.filter((a) => a.kind === "gateway") ?? [];
  const banks = d?.perAccount.filter((a) => a.kind === "bank") ?? [];
  const tot = (k: string) => gw.reduce((s, a) => s + (a[k] ?? 0), 0);

  return (
    <>
      <div className="no-print">
        <PageHeader title="Reconciliation report" subtitle="Per-account summary, settlement status and exceptions for a period. Print it or export CSVs for your CA / ERP."
          actions={<>
            <button className="btn-ghost" onClick={() => download(`/reports/transactions.csv?${qs}`, "reconciliation.csv")}><Download size={14} /> Transactions</button>
            <button className="btn-ghost" onClick={() => download(`/reports/settlements.csv?${qs}`, "settlements.csv")}><Download size={14} /> Settlements</button>
            <button className="btn-ghost" onClick={() => download(`/reports/exceptions.csv?${qs}`, "exceptions.csv")}><Download size={14} /> Exceptions</button>
            <button className="btn-primary" onClick={() => print()}><Printer size={14} /> Print / PDF</button>
          </>} />
        <div className="card mb-6 flex flex-wrap items-center gap-2 p-3">
          {p.map(([l, f, t]) => <button key={l} className={`rounded-full px-3 py-1 text-sm ring-1 ring-inset ${range.from === f && range.to === t ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white text-slate-600 ring-slate-200"}`} onClick={() => setRange({ from: f, to: t })}>{l}</button>)}
          <input type="date" className="input ml-auto w-auto" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
          <span className="text-slate-400">to</span>
          <input type="date" className="input w-auto" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
        </div>
      </div>

      {d && (
        <div className="card space-y-8 p-6 print:border-0 print:shadow-none">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-4">
            <div><h2 className="text-lg font-semibold text-slate-900">{d.org}: payment reconciliation</h2><div className="text-sm text-slate-500">{fmtDate(d.from)} – {fmtDate(d.to)}</div></div>
            <div className="text-right text-xs text-slate-400">Generated {fmtTime(d.generatedAt)}<br />SettleSense</div>
          </div>

          <section>
            <h3 className="mb-2 font-semibold text-slate-900">Gateways</h3>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="border-b border-slate-200"><tr><th className="th">Gateway</th><th className="th text-right">Payments</th><th className="th text-right">Gross</th><th className="th text-right">Refunds</th><th className="th text-right">Fees + GST</th><th className="th text-right">Net</th><th className="th text-right">Settled</th><th className="th text-right">Unsettled</th><th className="th text-right">Failed</th><th className="th text-right">Match</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {gw.map((a) => (
                    <tr key={a.id}>
                      <td className="td font-medium">{a.name}<div className="text-xs font-normal text-slate-400">→ {a.settlesTo ?? "any bank"}</div></td>
                      <td className="td text-right tabular-nums">{a.payments}</td><td className="td text-right tabular-nums">{inr(a.gross, true)}</td>
                      <td className="td text-right tabular-nums">{inr(a.refundAmount, true)}<div className="text-xs text-slate-400">{a.refunds}</div></td>
                      <td className="td text-right tabular-nums">{inr(a.fees, true)}</td><td className="td text-right tabular-nums font-medium">{inr(a.net, true)}</td>
                      <td className="td text-right tabular-nums text-emerald-700">{inr(a.settled, true)}</td><td className="td text-right tabular-nums text-amber-700">{inr(a.unsettled, true)}</td>
                      <td className="td text-right tabular-nums">{a.failed}</td><td className="td text-right tabular-nums">{a.matchRate}%</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-slate-200 font-semibold">
                    <td className="td">Total</td><td className="td text-right tabular-nums">{tot("payments")}</td><td className="td text-right tabular-nums">{inr(tot("gross"), true)}</td><td className="td text-right tabular-nums">{inr(tot("refundAmount"), true)}</td><td className="td text-right tabular-nums">{inr(tot("fees"), true)}</td><td className="td text-right tabular-nums">{inr(tot("net"), true)}</td><td className="td text-right tabular-nums">{inr(tot("settled"), true)}</td><td className="td text-right tabular-nums">{inr(tot("unsettled"), true)}</td><td className="td text-right tabular-nums">{tot("failed")}</td><td className="td" />
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h3 className="mb-2 font-semibold text-slate-900">Bank accounts</h3>
            <table className="w-full">
              <thead className="border-b border-slate-200"><tr><th className="th">Account</th><th className="th text-right">Total credits</th><th className="th text-right">Total debits</th><th className="th text-right">Gateway settlements</th><th className="th text-right">Matched credits</th><th className="th text-right">Unmatched settlements</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {banks.map((a) => (
                  <tr key={a.id}>
                    <td className="td font-medium">{a.name}</td><td className="td text-right tabular-nums">{inr(a.creditAmount, true)}</td><td className="td text-right tabular-nums">{inr(a.debitAmount, true)}</td>
                    <td className="td text-right tabular-nums">{inr(a.settlementAmount, true)}<div className="text-xs text-slate-400">{a.settlementCredits} credits</div></td>
                    <td className="td text-right tabular-nums">{a.matchedCredits}</td><td className={`td text-right tabular-nums ${a.unmatchedSettlementCredits ? "font-semibold text-red-600" : ""}`}>{a.unmatchedSettlementCredits}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section>
            <h3 className="mb-2 font-semibold text-slate-900">Exceptions</h3>
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {d.byType.map((t) => (
                <div key={t.type} className="rounded-lg border border-slate-200 p-3">
                  <div className="text-xs text-slate-500">{EXCEPTION_LABEL[t.type]}</div>
                  <div className="text-lg font-semibold">{t.open} open</div>
                  <div className="text-xs text-slate-500">{inr(t.amount)} · {t.resolved} resolved · {t.ignored} ignored</div>
                </div>
              ))}
            </div>
            <table className="w-full">
              <thead className="border-b border-slate-200"><tr><th className="th">Date</th><th className="th">Account</th><th className="th">Exception</th><th className="th">Severity</th><th className="th">Status</th><th className="th text-right">Amount</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {d.exceptions.filter((e) => e.type !== "refund" && e.type !== "failed_transaction").map((e) => (
                  <tr key={e.id}>
                    <td className="td whitespace-nowrap text-xs">{fmtDate(e.transaction?.date)}</td><td className="td text-xs">{e.transaction?.account.name}</td>
                    <td className="td text-sm">{e.title}{e.note && <div className="text-xs text-slate-500">📝 {e.note}</div>}</td>
                    <td className="td"><Badge value={e.severity} /></td><td className="td"><Badge value={e.status} /></td><td className="td text-right tabular-nums">{inr(e.amount, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-slate-400">Refunds and failed transactions are summarised above. Use the Exceptions CSV for the full list.</p>
          </section>
        </div>
      )}
    </>
  );
}
