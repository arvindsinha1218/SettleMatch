import { useState } from "react";
import { useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, EyeOff, RotateCcw } from "lucide-react";
import { api, EXCEPTION_LABEL, fmtDate, inr, patch, post, type Exception } from "../lib/api";
import { Badge, Empty, ErrorText, Field, Modal, PageHeader } from "../components/ui";
import { TxnModal } from "./Transactions";

type Resp = { rows: Exception[]; counts: { type: string; status: string; _count: number; _sum: { amount: number | null } }[] };
const TYPES = ["missing_settlement", "amount_mismatch", "duplicate_payment", "failed_but_settled", "unmatched_credit", "refund", "failed_transaction"];

export default function Exceptions() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const type = params.get("type") ?? "";
  const status = params.get("status") ?? "open";
  const severity = params.get("severity") ?? "";
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n); setSel(new Set()); };
  const q = useQuery({ queryKey: ["exceptions", type, status, severity], queryFn: () => api<Resp>(`/exceptions?${new URLSearchParams({ type, status, severity })}`) });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [resolve, setResolve] = useState<Exception | null>(null);
  const [note, setNote] = useState("");
  const [txn, setTxn] = useState<string | null>(null);
  const update = useMutation({ mutationFn: (b: { id: string; status: string; note?: string }) => patch(`/exceptions/${b.id}`, b), onSuccess: () => { setResolve(null); qc.invalidateQueries(); } });
  const bulk = useMutation({ mutationFn: (s: string) => post("/exceptions/bulk", { ids: [...sel], status: s }), onSuccess: () => { setSel(new Set()); qc.invalidateQueries(); } });

  const openCount = (t: string) => q.data?.counts.filter((c) => (!t || c.type === t) && c.status === "open").reduce((s, c) => s + c._count, 0) ?? 0;
  const rows = q.data?.rows ?? [];

  return (
    <>
      <PageHeader title="Exceptions" subtitle="Everything the matching engine could not explain. Resolve each with a note; notes stay when matching re-runs." />
      <div className="mb-4 flex flex-wrap gap-2">
        <button onClick={() => set("type", "")} className={`rounded-full px-3 py-1 text-sm ring-1 ring-inset ${!type ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white text-slate-600 ring-slate-200"}`}>All <span className="opacity-70">{openCount("")}</span></button>
        {TYPES.map((t) => (
          <button key={t} onClick={() => set("type", t)} className={`rounded-full px-3 py-1 text-sm ring-1 ring-inset ${type === t ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white text-slate-600 ring-slate-200"}`}>{EXCEPTION_LABEL[t]} <span className="opacity-70">{openCount(t)}</span></button>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select className="input w-auto" value={status} onChange={(e) => set("status", e.target.value)}><option value="open">Open</option><option value="resolved">Resolved</option><option value="ignored">Ignored</option><option value="">All statuses</option></select>
        <select className="input w-auto" value={severity} onChange={(e) => set("severity", e.target.value)}><option value="">Any severity</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
        {sel.size > 0 && (
          <div className="ml-auto flex items-center gap-2 text-sm">
            <span className="text-slate-500">{sel.size} selected</span>
            <button className="btn-ghost" onClick={() => bulk.mutate("resolved")}><CheckCircle2 size={14} /> Resolve</button>
            <button className="btn-ghost" onClick={() => bulk.mutate("ignored")}><EyeOff size={14} /> Ignore</button>
          </div>
        )}
      </div>

      <div className="card overflow-x-auto">
        {rows.length === 0 ? <Empty>{q.isLoading ? "Loading…" : "No exceptions here 🎉"}</Empty> : (
          <table className="w-full">
            <thead><tr>
              <th className="th w-8"><input type="checkbox" checked={sel.size === rows.length} onChange={(e) => setSel(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} /></th>
              <th className="th">Severity</th><th className="th">Exception</th><th className="th">Account</th><th className="th">Date</th><th className="th text-right">Amount</th><th className="th">Status</th><th className="th" />
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((e) => (
                <tr key={e.id} className="align-top">
                  <td className="td"><input type="checkbox" checked={sel.has(e.id)} onChange={() => { const n = new Set(sel); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); setSel(n); }} /></td>
                  <td className="td"><Badge value={e.severity} /></td>
                  <td className="td max-w-xl">
                    <div className="text-xs font-medium uppercase tracking-wide text-slate-400">{EXCEPTION_LABEL[e.type]}</div>
                    <button className="text-left font-medium text-slate-800 hover:text-indigo-700" onClick={() => e.transaction && setTxn(e.transaction.id)}>{e.title}</button>
                    <div className="mt-0.5 text-xs text-slate-500">{e.detail}</div>
                    {e.note && <div className="mt-1 rounded bg-slate-50 px-2 py-1 text-xs text-slate-600">📝 {e.note}</div>}
                  </td>
                  <td className="td whitespace-nowrap text-xs">{e.transaction?.account.name ?? "—"}</td>
                  <td className="td whitespace-nowrap text-xs">{fmtDate(e.transaction?.date)}</td>
                  <td className="td whitespace-nowrap text-right font-medium tabular-nums">{inr(e.amount, true)}</td>
                  <td className="td"><Badge value={e.status} /></td>
                  <td className="td whitespace-nowrap text-right">
                    {e.status === "open"
                      ? <button className="btn-ghost" onClick={() => { setResolve(e); setNote(e.note ?? ""); }}>Resolve</button>
                      : <button className="btn-ghost px-2" title="Reopen" onClick={() => update.mutate({ id: e.id, status: "open" })}><RotateCcw size={14} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Modal open={!!resolve} onClose={() => setResolve(null)} title="Resolve exception">
        {resolve && (
          <form className="space-y-3" onSubmit={(ev) => { ev.preventDefault(); update.mutate({ id: resolve.id, status: "resolved", note }); }}>
            <div className="rounded-lg bg-slate-50 p-3 text-sm"><b>{resolve.title}</b><div className="mt-1 text-xs text-slate-500">{resolve.detail}</div></div>
            <Field label="Resolution note" hint="e.g. “Razorpay credited on 12 Dec under UTR …”, “Refunded to customer”, “Ticket #4821 raised with Cashfree”">
              <textarea className="input min-h-24" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <ErrorText error={update.error} />
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => update.mutate({ id: resolve.id, status: "ignored", note })}>Ignore</button>
              <button className="btn-primary" disabled={update.isPending}>Mark resolved</button>
            </div>
          </form>
        )}
      </Modal>
      <TxnModal id={txn} onClose={() => setTxn(null)} />
    </>
  );
}
