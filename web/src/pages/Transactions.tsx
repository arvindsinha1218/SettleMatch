import { useState } from "react";
import { useSearchParams } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { api, fmtDate, fmtTime, inr, RULE_LABEL, type Account, type Txn } from "../lib/api";
import { Badge, Empty, Modal, PageHeader } from "../components/ui";

type Page = { rows: Txn[]; total: number; page: number; size: number; credit: number; debit: number };

export default function Transactions() {
  const [params, setParams] = useSearchParams();
  const f = Object.fromEntries(params.entries());
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); if (k !== "page") n.delete("page"); setParams(n); };
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: () => api<Account[]>("/accounts") });
  const q = useQuery({ queryKey: ["transactions", f], queryFn: () => api<Page>(`/transactions?${params.toString()}`), placeholderData: keepPreviousData });
  const [search, setSearch] = useState(f.q ?? "");
  const [open, setOpen] = useState<string | null>(null);
  const page = Number(f.page ?? 1);
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.size)) : 1;

  return (
    <>
      <PageHeader title="Transactions" subtitle="Every imported bank and gateway row, with its reconciliation status." />
      <div className="card mb-4 flex flex-wrap items-end gap-3 p-3">
        <form className="relative min-w-56 flex-1" onSubmit={(e) => { e.preventDefault(); set("q", search); }}>
          <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
          <input className="input pl-8" placeholder="Search payment ID, UTR, order, customer, amount…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </form>
        <select className="input w-auto" value={f.accountId ?? ""} onChange={(e) => set("accountId", e.target.value)}>
          <option value="">All accounts</option>
          {accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <select className="input w-auto" value={f.kind ?? ""} onChange={(e) => set("kind", e.target.value)}>
          <option value="">All types</option>
          {["payment", "refund", "chargeback", "settlement", "transfer", "payout"].map((k) => <option key={k} value={k} className="capitalize">{k}</option>)}
        </select>
        <select className="input w-auto" value={f.status ?? ""} onChange={(e) => set("status", e.target.value)}>
          <option value="">Any status</option><option value="success">Success</option><option value="failed">Failed</option><option value="pending">Pending</option>
        </select>
        <select className="input w-auto" value={f.matched ?? ""} onChange={(e) => set("matched", e.target.value)}>
          <option value="">Matched or not</option><option value="yes">Matched</option><option value="no">Unmatched</option>
        </select>
        <input type="date" className="input w-auto" value={f.from ?? ""} onChange={(e) => set("from", e.target.value)} />
        <input type="date" className="input w-auto" value={f.to ?? ""} onChange={(e) => set("to", e.target.value)} />
      </div>

      <div className="card overflow-x-auto">
        <div className="flex flex-wrap gap-4 border-b border-slate-100 px-4 py-2.5 text-xs text-slate-500">
          <span>{q.data?.total.toLocaleString("en-IN") ?? "…"} transactions</span>
          <span className="text-emerald-700">Credits {inr(q.data?.credit, true)}</span>
          <span className="text-red-600">Debits {inr(q.data?.debit, true)}</span>
        </div>
        {q.data?.rows.length === 0 ? <Empty>No transactions match these filters.</Empty> : (
          <table className="w-full">
            <thead><tr><th className="th">Date</th><th className="th">Account</th><th className="th">Type</th><th className="th">Reference / narration</th><th className="th text-right">Amount</th><th className="th text-right">Fee</th><th className="th text-right">Net</th><th className="th">Reconciled</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {q.data?.rows.map((t) => (
                <tr key={t.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(t.id)}>
                  <td className="td whitespace-nowrap">{fmtTime(t.date)}</td>
                  <td className="td whitespace-nowrap text-xs">{t.account.name}</td>
                  <td className="td"><span className="capitalize">{t.kind}</span>{t.status !== "success" && <> <Badge value={t.status} /></>}</td>
                  <td className="td max-w-sm"><div className="truncate text-xs text-slate-700">{t.reference ?? t.description ?? "—"}</div><div className="truncate text-xs text-slate-400">{[t.orderId, t.customer, t.utr && `UTR ${t.utr}`].filter(Boolean).join(" · ")}</div></td>
                  <td className={`td whitespace-nowrap text-right tabular-nums ${t.direction === "credit" ? "text-emerald-700" : "text-red-600"}`}>{t.direction === "credit" ? "+" : "−"}{inr(t.amount, true)}</td>
                  <td className="td text-right tabular-nums text-slate-500">{t.fee ? inr(t.fee, true) : "—"}</td>
                  <td className="td text-right tabular-nums">{inr(t.net, true)}</td>
                  <td className="td">{t.match ? <Badge value="matched" label={RULE_LABEL[t.match.rule]} /> : t.status === "success" && ["payment", "refund", "settlement"].includes(t.kind) ? <Badge value="unmatched" /> : <span className="text-xs text-slate-400">n/a</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-sm">
          <span className="text-slate-500">Page {page} of {pages}</span>
          <div className="flex gap-2">
            <button className="btn-ghost" disabled={page <= 1} onClick={() => set("page", String(page - 1))}>Previous</button>
            <button className="btn-ghost" disabled={page >= pages} onClick={() => set("page", String(page + 1))}>Next</button>
          </div>
        </div>
      </div>
      <TxnModal id={open} onClose={() => setOpen(null)} />
    </>
  );
}

export function TxnModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ["transaction", id], queryFn: () => api<any>(`/transactions/${id}`), enabled: !!id });
  const t = q.data;
  const rows: [string, React.ReactNode][] = t ? [
    ["Account", t.account.name], ["Date", fmtTime(t.date)], ["Type", <span className="capitalize">{t.kind} · {t.direction}</span>], ["Status", <Badge value={t.status} />],
    ["Amount", inr(t.amount, true)], ["Fee + GST", inr(t.fee, true)], ["Net", inr(t.net, true)], ["Reference", t.reference], ["UTR", t.utr], ["Settlement ID", t.settlementId],
    ["Order ID", t.orderId], ["Customer", t.customer], ["Method", t.method], ["Narration", t.description], ["Imported from", t.import ? `${t.import.fileName} (${fmtDate(t.import.createdAt)})` : "—"],
  ] : [];
  return (
    <Modal open={!!id} onClose={onClose} title="Transaction" wide>
      {t && (
        <div className="space-y-4">
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            {rows.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => <div key={k} className="flex gap-2"><dt className="w-28 shrink-0 text-slate-500">{k}</dt><dd className="min-w-0 break-words text-slate-800">{v}</dd></div>)}
          </dl>
          {t.match && (
            <div className="rounded-lg border border-slate-200">
              <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2 text-sm"><span className="font-medium">Matched by {RULE_LABEL[t.match.rule]} · {t.match.confidence}% confidence</span><span className="text-xs text-slate-500">{t.match.transactions.length} rows</span></div>
              <div className="max-h-60 overflow-y-auto">
                <table className="w-full"><tbody className="divide-y divide-slate-100">
                  {t.match.transactions.map((m: any) => <tr key={m.id} className={m.id === t.id ? "bg-indigo-50" : ""}><td className="td text-xs">{fmtDate(m.date)}</td><td className="td text-xs">{m.account.name}</td><td className="td text-xs">{m.reference ?? m.description}</td><td className="td text-right text-xs tabular-nums">{m.direction === "credit" ? "+" : "−"}{inr(m.source === "bank" ? m.amount : m.net, true)}</td></tr>)}
                </tbody></table>
              </div>
            </div>
          )}
          {t.exceptions?.length > 0 && <div className="space-y-1">{t.exceptions.map((e: any) => <div key={e.id} className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"><b>{e.title}</b> · {e.detail}</div>)}</div>}
        </div>
      )}
    </Modal>
  );
}
