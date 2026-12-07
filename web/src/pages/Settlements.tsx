import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Link2, Unlink } from "lucide-react";
import { api, del, fmtDate, fmtTime, inr, post, RULE_LABEL, type Txn } from "../lib/api";
import { Badge, Empty, ErrorText, Modal, PageHeader } from "../components/ui";

type MatchRow = {
  id: string; rule: string; confidence: number; status: string; expected: number; received: number; difference: number;
  bank?: { id: string; date: string; amount: number; description: string | null; account: string }; gateway: string; provider?: string; count: number; utr: string | null; from: string | null; to: string | null;
};

export default function Settlements() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"matched" | "unmatched">("matched");
  const [filter, setFilter] = useState({ rule: "", issue: "" });
  const matches = useQuery({ queryKey: ["matches", filter], queryFn: () => api<MatchRow[]>(`/recon/matches?${new URLSearchParams(filter)}`) });
  const unmatched = useQuery({ queryKey: ["transactions", "unmatched-credits"], queryFn: () => api<{ rows: Txn[] }>("/transactions?source=bank&direction=credit&matched=no&size=200"), enabled: tab === "unmatched" });
  const [detail, setDetail] = useState<string | null>(null);
  const [matchFor, setMatchFor] = useState<string | null>(null);
  const confirmM = useMutation({ mutationFn: (id: string) => post(`/recon/matches/${id}/confirm`), onSuccess: () => qc.invalidateQueries({ queryKey: ["matches"] }) });

  const totals = useMemo(() => (matches.data ?? []).reduce((s, m) => ({ expected: s.expected + m.expected, received: s.received + m.received, issues: s.issues + (Math.abs(m.difference) > 1 ? 1 : 0) }), { expected: 0, received: 0, issues: 0 }), [matches.data]);

  return (
    <>
      <PageHeader title="Settlements" subtitle="Gateway settlement batches matched to bank credits. Confirm automatic matches, or match unexplained credits by hand." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
          {(["matched", "unmatched"] as const).map((t) => <button key={t} onClick={() => setTab(t)} className={`rounded-md px-3 py-1 text-sm ${tab === t ? "bg-indigo-600 text-white" : "text-slate-600"}`}>{t === "matched" ? "Matched settlements" : "Unmatched bank credits"}</button>)}
        </div>
        {tab === "matched" && (
          <>
            <select className="input w-auto" value={filter.rule} onChange={(e) => setFilter({ ...filter, rule: e.target.value })}>
              <option value="">All rules</option>{Object.entries(RULE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <label className="flex items-center gap-1.5 text-sm text-slate-600"><input type="checkbox" checked={filter.issue === "yes"} onChange={(e) => setFilter({ ...filter, issue: e.target.checked ? "yes" : "" })} /> Only with a difference</label>
          </>
        )}
      </div>

      {tab === "matched" ? (
        <div className="card overflow-x-auto">
          <div className="flex flex-wrap gap-4 border-b border-slate-100 px-4 py-2.5 text-xs text-slate-500">
            <span>{matches.data?.length ?? "…"} settlements</span><span>Expected {inr(totals.expected, true)}</span><span>Received {inr(totals.received, true)}</span>{totals.issues > 0 && <span className="text-red-600">{totals.issues} with a difference</span>}
          </div>
          {matches.data?.length === 0 ? <Empty>No settlements matched yet. Import a bank statement and a gateway report.</Empty> : (
            <table className="w-full">
              <thead><tr><th className="th">Bank credit</th><th className="th">Gateway</th><th className="th">UTR / batch</th><th className="th text-right">Txns</th><th className="th text-right">Expected</th><th className="th text-right">Received</th><th className="th text-right">Diff</th><th className="th">Rule</th><th className="th" /></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {matches.data?.map((m) => (
                  <tr key={m.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setDetail(m.id)}>
                    <td className="td whitespace-nowrap">{fmtDate(m.bank?.date)}<div className="text-xs text-slate-400">{m.bank?.account}</div></td>
                    <td className="td whitespace-nowrap">{m.gateway}<div className="text-xs text-slate-400">{m.from && `${fmtDate(m.from)}${m.to && m.to.slice(0, 10) !== m.from.slice(0, 10) ? ` – ${fmtDate(m.to)}` : ""}`}</div></td>
                    <td className="td max-w-[12rem] truncate font-mono text-xs">{m.utr ?? "—"}</td>
                    <td className="td text-right tabular-nums">{m.count}</td>
                    <td className="td text-right tabular-nums">{inr(m.expected, true)}</td>
                    <td className="td text-right tabular-nums">{inr(m.received, true)}</td>
                    <td className={`td text-right tabular-nums ${Math.abs(m.difference) > 1 ? "font-semibold text-red-600" : "text-slate-400"}`}>{Math.abs(m.difference) > 0.009 ? inr(m.difference, true) : "—"}</td>
                    <td className="td whitespace-nowrap"><Badge value={m.status} label={`${RULE_LABEL[m.rule]}${m.status === "auto" ? ` · ${m.confidence}%` : m.status === "confirmed" ? " ✓" : ""}`} /></td>
                    <td className="td text-right" onClick={(e) => e.stopPropagation()}>{m.status === "auto" && <button className="btn-ghost px-2" title="Confirm match" onClick={() => confirmM.mutate(m.id)}><Check size={14} /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="card overflow-x-auto">
          {unmatched.data?.rows.length === 0 ? <Empty>Every bank credit is matched.</Empty> : (
            <table className="w-full">
              <thead><tr><th className="th">Date</th><th className="th">Account</th><th className="th">Narration</th><th className="th text-right">Amount</th><th className="th" /></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {unmatched.data?.rows.map((t) => (
                  <tr key={t.id}>
                    <td className="td whitespace-nowrap">{fmtDate(t.date)}</td>
                    <td className="td whitespace-nowrap text-xs">{t.account.name}</td>
                    <td className="td max-w-md"><div className="truncate text-xs">{t.description}</div>{t.kind === "settlement" && <Badge value="medium" label="looks like a gateway settlement" />}</td>
                    <td className="td text-right tabular-nums text-emerald-700">+{inr(t.amount, true)}</td>
                    <td className="td text-right"><button className="btn-ghost" onClick={() => setMatchFor(t.id)}><Link2 size={14} /> Match</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      <MatchDetail id={detail} onClose={() => setDetail(null)} />
      <ManualMatch bankId={matchFor} onClose={() => setMatchFor(null)} />
    </>
  );
}

function MatchDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["match", id], queryFn: () => api<any>(`/recon/matches/${id}`), enabled: !!id });
  const un = useMutation({ mutationFn: () => del(`/recon/matches/${id}`), onSuccess: () => { qc.invalidateQueries(); onClose(); } });
  const m = q.data;
  const bank = m?.transactions.find((t: Txn) => t.source === "bank");
  const gw: Txn[] = m?.transactions.filter((t: Txn) => t.source === "gateway") ?? [];
  const gross = gw.reduce((s, t) => s + (t.direction === "credit" ? t.amount : -t.amount), 0);
  const fees = gw.reduce((s, t) => s + t.fee, 0);
  return (
    <Modal open={!!id} onClose={onClose} title="Settlement detail" wide>
      {m && (
        <div className="space-y-4">
          <div className="grid gap-3 text-sm sm:grid-cols-4">
            <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">Gross payments − refunds</div><div className="font-semibold tabular-nums">{inr(gross, true)}</div></div>
            <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">Fees + GST</div><div className="font-semibold tabular-nums">−{inr(fees, true)}</div></div>
            <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">Expected net</div><div className="font-semibold tabular-nums">{inr(m.expected, true)}</div></div>
            <div className={`rounded-lg p-3 ${Math.abs(m.difference) > 1 ? "bg-red-50" : "bg-emerald-50"}`}><div className="text-xs text-slate-500">Received in bank</div><div className="font-semibold tabular-nums">{inr(m.received, true)}{Math.abs(m.difference) > 1 && <span className="ml-1 text-xs text-red-600">({inr(m.difference, true)})</span>}</div></div>
          </div>
          {bank && <div className="rounded-lg border border-slate-200 p-3 text-sm"><div className="text-xs text-slate-500">{bank.account.name} · {fmtDate(bank.date)}</div><div className="font-mono text-xs">{bank.description}</div></div>}
          <div className="max-h-80 overflow-y-auto rounded-lg border border-slate-200">
            <table className="w-full">
              <thead className="sticky top-0 bg-slate-50"><tr><th className="th">Date</th><th className="th">Payment / refund</th><th className="th">Order</th><th className="th text-right">Amount</th><th className="th text-right">Fee</th><th className="th text-right">Net</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {gw.map((t) => (
                  <tr key={t.id}>
                    <td className="td whitespace-nowrap text-xs">{fmtTime(t.date)}</td>
                    <td className="td text-xs"><span className="capitalize">{t.kind}</span> · {t.reference}</td>
                    <td className="td text-xs">{t.orderId ?? "—"}</td>
                    <td className="td text-right text-xs tabular-nums">{inr(t.amount, true)}</td>
                    <td className="td text-right text-xs tabular-nums text-slate-500">{t.fee ? inr(t.fee, true) : "—"}</td>
                    <td className={`td text-right text-xs tabular-nums ${t.direction === "credit" ? "" : "text-red-600"}`}>{t.direction === "credit" ? "" : "−"}{inr(t.net, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-500">{RULE_LABEL[m.rule]} match · {m.confidence}% confidence · {m.status}</span>
            <button className="btn-danger" onClick={() => un.mutate()} disabled={un.isPending}><Unlink size={14} /> Unmatch</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function ManualMatch({ bankId, onClose }: { bankId: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["candidates", bankId], queryFn: () => api<{ bank: Txn; rows: (Txn & { account: { name: string } })[]; suggestions: { key: string; label: string; ids: string[]; net: number }[] }>(`/recon/candidates/${bankId}`), enabled: !!bankId });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const save = useMutation({ mutationFn: () => post("/recon/matches", { bankId, gatewayIds: [...sel] }), onSuccess: () => { qc.invalidateQueries(); setSel(new Set()); onClose(); } });
  const rows = q.data?.rows ?? [];
  const selNet = rows.filter((r) => sel.has(r.id)).reduce((s, r) => s + (r.direction === "credit" ? r.net : -r.net), 0);
  const diff = (q.data?.bank.amount ?? 0) - selNet;
  const toggle = (id: string) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); setSel(n); };

  return (
    <Modal open={!!bankId} onClose={() => { setSel(new Set()); onClose(); }} title="Match bank credit manually" wide>
      {q.data && (
        <div className="space-y-4">
          <div className="rounded-lg bg-slate-50 p-3 text-sm"><b>{inr(q.data.bank.amount, true)}</b> on {fmtDate(q.data.bank.date)} · <span className="font-mono text-xs">{q.data.bank.description}</span></div>
          {q.data.suggestions.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-medium text-slate-500">Closest unmatched batches</div>
              <div className="flex flex-wrap gap-2">
                {q.data.suggestions.map((s) => <button key={s.key} className="btn-ghost text-xs" onClick={() => setSel(new Set(s.ids))}>{s.label} · {inr(s.net, true)}</button>)}
              </div>
            </div>
          )}
          {rows.length === 0 ? <Empty>No unmatched gateway transactions from the 10 days before this credit. Import the gateway report for that period first.</Empty> : (
            <div className="max-h-80 overflow-y-auto rounded-lg border border-slate-200">
              <table className="w-full">
                <thead className="sticky top-0 bg-slate-50"><tr><th className="th w-8" /><th className="th">Date</th><th className="th">Gateway</th><th className="th">Reference</th><th className="th">UTR</th><th className="th text-right">Net</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.id} className={`cursor-pointer ${sel.has(r.id) ? "bg-indigo-50" : "hover:bg-slate-50"}`} onClick={() => toggle(r.id)}>
                      <td className="td"><input type="checkbox" readOnly checked={sel.has(r.id)} /></td>
                      <td className="td whitespace-nowrap text-xs">{fmtTime(r.date)}</td>
                      <td className="td text-xs">{r.account.name}</td>
                      <td className="td text-xs"><span className="capitalize">{r.kind}</span> · {r.reference}</td>
                      <td className="td font-mono text-xs">{r.utr ?? r.settlementId ?? "—"}</td>
                      <td className={`td text-right text-xs tabular-nums ${r.direction === "credit" ? "" : "text-red-600"}`}>{r.direction === "credit" ? "" : "−"}{inr(r.net, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ErrorText error={save.error} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm">{sel.size} selected · net {inr(selNet, true)} · <span className={Math.abs(diff) > 1 ? "font-medium text-red-600" : "text-emerald-700"}>difference {inr(diff, true)}</span></span>
            <button className="btn-primary" disabled={!sel.size || save.isPending} onClick={() => save.mutate()}><Link2 size={14} /> Match {sel.size} transaction(s)</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
