import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, CheckCircle2, EyeOff, HandCoins, RotateCcw } from "lucide-react";
import { api, EXCEPTION_LABEL, fmtDate, fmtTime, inr, LEAKAGE_LABEL, patch, post, type Exception, type RecoveryCase } from "../lib/api";
import { Badge, Empty, ErrorText, Field, Modal, PageHeader } from "../components/ui";
import { TxnModal } from "./Transactions";

type Row = Exception & { case: { id: string; number: string; status: string } | null };
type Resp = { rows: Row[]; counts: { type: string; status: string; _count: number; _sum: { amount: number | null } }[] };
const TYPES = ["missing_settlement", "amount_mismatch", "fee_discrepancy", "delayed_settlement", "duplicate_payment", "failed_but_settled", "unmatched_credit", "refund", "failed_transaction"];
const LEAK_TONE: Record<string, string> = { gateway: "text-red-600", customer: "text-amber-600", chargeback: "text-violet-600" };

/** Explanation modal: shows the saved explanation, or asks the AI assistant for one. */
function ExplainModal({ ex, onClose }: { ex: Row | null; onClose: () => void }) {
  const qc = useQueryClient();
  const run = useMutation({
    mutationFn: () => post<{ explanation: string; engine: "ai" | "template"; warnings: number[] }>(`/exceptions/${ex!.id}/explain`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["exceptions"] }),
  });
  const close = () => { run.reset(); onClose(); };
  const text = run.data?.explanation ?? ex?.aiExplanation;
  return (
    <Modal open={!!ex} onClose={close} title={<span className="flex items-center gap-2"><Bot size={18} className="text-indigo-600" /> Explain this exception</span>} wide>
      {ex && (
        <div className="space-y-3">
          <div className="rounded-lg bg-slate-50 p-3 text-sm">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-400">{EXCEPTION_LABEL[ex.type]}</div>
            <b>{ex.title}</b><div className="mt-1 text-xs text-slate-500">{ex.detail}</div>
          </div>
          {text ? (
            <div className="whitespace-pre-wrap rounded-lg border border-slate-200 p-4 text-sm leading-relaxed text-slate-700">{text}</div>
          ) : (
            <p className="text-sm text-slate-500">Get a plain-language explanation of what probably happened and what to check next, based on the transactions behind this exception.</p>
          )}
          {run.data && <p className="text-xs text-slate-400">{run.data.engine === "ai" ? "Written by the AI assistant" : "AI is not configured, so this is a rule-based explanation"} · figures come from your imported records.</p>}
          {!run.data && ex.aiAt && <p className="text-xs text-slate-400">Generated {fmtTime(ex.aiAt)}</p>}
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">AI assists with analysis. Verify every amount against the gateway report and bank statement before acting on it.</p>
          <ErrorText error={run.error} />
          <div className="flex justify-end gap-2">
            <button className="btn-ghost" onClick={close}>Close</button>
            <button className="btn-primary" disabled={run.isPending} onClick={() => run.mutate()}><Bot size={14} /> {run.isPending ? "Analysing…" : text ? "Regenerate" : "Explain"}</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function Exceptions() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const type = params.get("type") ?? "";
  const status = params.get("status") ?? "open";
  const severity = params.get("severity") ?? "";
  const leakage = params.get("leakage") ?? "";
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n); setSel(new Set()); };
  const q = useQuery({ queryKey: ["exceptions", type, status, severity], queryFn: () => api<Resp>(`/exceptions?${new URLSearchParams({ type, status, severity })}`) });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [resolve, setResolve] = useState<Row | null>(null);
  const [explain, setExplain] = useState<Row | null>(null);
  const [note, setNote] = useState("");
  const [txn, setTxn] = useState<string | null>(null);
  const update = useMutation({ mutationFn: (b: { id: string; status: string; note?: string }) => patch(`/exceptions/${b.id}`, b), onSuccess: () => { setResolve(null); qc.invalidateQueries(); } });
  const bulk = useMutation({ mutationFn: (s: string) => post("/exceptions/bulk", { ids: [...sel], status: s }), onSuccess: () => { setSel(new Set()); qc.invalidateQueries(); } });
  const createCase = useMutation({
    mutationFn: () => post<RecoveryCase>("/cases", { exceptionIds: [...sel] }),
    onSuccess: (c) => { qc.invalidateQueries(); nav(`/recovery/${c.id}`); },
  });

  const openCount = (t: string) => q.data?.counts.filter((c) => (!t || c.type === t) && c.status === "open").reduce((s, c) => s + c._count, 0) ?? 0;
  const rows = (q.data?.rows ?? []).filter((r) => !leakage || r.leakage === leakage);
  const selected = rows.filter((r) => sel.has(r.id));
  const selRecoverable = selected.reduce((s, r) => s + r.recoverable, 0);
  const canCase = selected.length > 0 && selected.every((r) => !r.caseId && r.recoverable > 0) && new Set(selected.map((r) => r.leakage)).size === 1;

  return (
    <>
      <PageHeader title="Exceptions" subtitle="Everything the matching engine could not explain. Resolve each with a note, or open a recovery case for money owed to you." />
      <div className="mb-4 flex flex-wrap gap-2">
        <button onClick={() => set("type", "")} className={`rounded-full px-3 py-1 text-sm ring-1 ring-inset ${!type ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white text-slate-600 ring-slate-200"}`}>All <span className="opacity-70">{openCount("")}</span></button>
        {TYPES.map((t) => (
          <button key={t} onClick={() => set("type", t)} className={`rounded-full px-3 py-1 text-sm ring-1 ring-inset ${type === t ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white text-slate-600 ring-slate-200"}`}>{EXCEPTION_LABEL[t]} <span className="opacity-70">{openCount(t)}</span></button>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select className="input w-auto" value={status} onChange={(e) => set("status", e.target.value)}><option value="open">Open</option><option value="resolved">Resolved</option><option value="ignored">Ignored</option><option value="">All statuses</option></select>
        <select className="input w-auto" value={severity} onChange={(e) => set("severity", e.target.value)}><option value="">Any severity</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
        <select className="input w-auto" value={leakage} onChange={(e) => set("leakage", e.target.value)}><option value="">Any money impact</option><option value="gateway">Owed by gateway</option><option value="customer">Owed to customer</option><option value="chargeback">Chargeback</option><option value="none">No money at risk</option></select>
        {sel.size > 0 && (
          <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-500">{sel.size} selected{selRecoverable > 0 && ` · ${inr(selRecoverable, true)} recoverable`}</span>
            <button className="btn-primary" disabled={!canCase || createCase.isPending} onClick={() => createCase.mutate()}
              title={canCase ? "Open a recovery case for these exceptions" : "Select exceptions with a recoverable amount, all owed by the gateway or all owed to customers, and not already in a case"}>
              <HandCoins size={14} /> Create recovery case
            </button>
            <button className="btn-ghost" onClick={() => bulk.mutate("resolved")}><CheckCircle2 size={14} /> Resolve</button>
            <button className="btn-ghost" onClick={() => bulk.mutate("ignored")}><EyeOff size={14} /> Ignore</button>
          </div>
        )}
      </div>
      <ErrorText error={createCase.error} />

      <div className="card mt-2 overflow-x-auto">
        {rows.length === 0 ? <Empty>{q.isLoading ? "Loading…" : "No exceptions here 🎉"}</Empty> : (
          <table className="w-full">
            <thead><tr>
              <th className="th w-8"><input type="checkbox" checked={sel.size === rows.length} onChange={(e) => setSel(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} /></th>
              <th className="th">Severity</th><th className="th">Exception</th><th className="th">Account</th><th className="th">Date</th><th className="th text-right">Amount</th><th className="th text-right">Recoverable</th><th className="th">Status</th><th className="th" />
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((e) => (
                <tr key={e.id} className="align-top">
                  <td className="td"><input type="checkbox" checked={sel.has(e.id)} onChange={() => { const n = new Set(sel); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); setSel(n); }} /></td>
                  <td className="td"><Badge value={e.severity} /></td>
                  <td className="td max-w-xl">
                    <div className="text-xs font-medium uppercase tracking-wide text-slate-400">{EXCEPTION_LABEL[e.type] ?? e.type}</div>
                    <button className="text-left font-medium text-slate-800 hover:text-indigo-700" onClick={() => e.transaction && setTxn(e.transaction.id)}>{e.title}</button>
                    <div className="mt-0.5 text-xs text-slate-500">{e.detail}</div>
                    {e.note && <div className="mt-1 rounded bg-slate-50 px-2 py-1 text-xs text-slate-600">📝 {e.note}</div>}
                    {e.case && <Link to={`/recovery/${e.case.id}`} className="mt-1 inline-flex items-center gap-1 rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700"><HandCoins size={12} /> {e.case.number} · {e.case.status.replace(/_/g, " ")}</Link>}
                  </td>
                  <td className="td whitespace-nowrap text-xs">{e.transaction?.account.name ?? "—"}</td>
                  <td className="td whitespace-nowrap text-xs">{fmtDate(e.transaction?.date)}</td>
                  <td className="td whitespace-nowrap text-right font-medium tabular-nums">{inr(e.amount, true)}</td>
                  <td className="td whitespace-nowrap text-right tabular-nums">
                    {e.recoverable > 0 ? <><div className={`font-medium ${LEAK_TONE[e.leakage] ?? ""}`}>{inr(e.recoverable, true)}</div><div className="text-xs text-slate-400">{LEAKAGE_LABEL[e.leakage]}</div></> : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="td"><Badge value={e.status} /></td>
                  <td className="td whitespace-nowrap text-right">
                    <button className={`btn-ghost px-2 ${e.aiExplanation ? "text-indigo-600" : ""}`} title={e.aiExplanation ? "View explanation" : "Explain with AI"} onClick={() => setExplain(e)}><Bot size={14} /></button>
                    {e.status === "open"
                      ? <button className="btn-ghost ml-1" onClick={() => { setResolve(e); setNote(e.note ?? ""); }}>Resolve</button>
                      : <button className="btn-ghost ml-1 px-2" title="Reopen" onClick={() => update.mutate({ id: e.id, status: "open" })}><RotateCcw size={14} /></button>}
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
      <ExplainModal ex={explain} onClose={() => setExplain(null)} />
      <TxnModal id={txn} onClose={() => setTxn(null)} />
    </>
  );
}
