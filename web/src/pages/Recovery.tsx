import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Bot, CalendarClock, Copy, Download, FileText, HandCoins, Mail, MessageSquarePlus, Printer, Save } from "lucide-react";
import { api, CASE_STATUS, download, EXCEPTION_LABEL, fmtDate, fmtTime, inr, isoDay, LEAKAGE_LABEL, patch, post, type CaseEvent, type Exception, type RecoveryCase } from "../lib/api";
import { Badge, Empty, ErrorText, Field, Modal, PageHeader, Stat } from "../components/ui";

type ListRow = RecoveryCase & { _count: { exceptions: number } };
type ListResp = { rows: ListRow[]; totals: { open: number; claimedOpen: number; recovered: number; writtenOff: number; followUpsDue: number } };
type Detail = RecoveryCase & { exceptions: Exception[]; events: CaseEvent[] };

const STATUS_TONE: Record<string, string> = {
  draft: "bg-slate-100 text-slate-600 ring-slate-200", raised: "bg-sky-50 text-sky-700 ring-sky-200", in_progress: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  recovered: "bg-emerald-50 text-emerald-700 ring-emerald-200", partially_recovered: "bg-amber-50 text-amber-700 ring-amber-200", written_off: "bg-red-50 text-red-600 ring-red-200", closed: "bg-slate-100 text-slate-500 ring-slate-200",
};
export const CaseStatus = ({ s }: { s: string }) => <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_TONE[s] ?? STATUS_TONE.draft}`}>{CASE_STATUS[s] ?? s}</span>;
const overdue = (d: string | null) => !!d && new Date(d) <= new Date();

// ---------------- List ----------------
export default function Recovery() {
  const [status, setStatus] = useState("open");
  const q = useQuery({ queryKey: ["cases", status], queryFn: () => api<ListResp>(`/cases?status=${status}`) });
  const t = q.data?.totals;
  return (
    <>
      <PageHeader title="Recovery cases" subtitle="Money owed by gateways (or owed back to customers), from first ticket to final credit." actions={<Link to="/exceptions?leakage=gateway" className="btn-primary"><HandCoins size={14} /> New case from exceptions</Link>} />
      {t && (
        <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat label="Open cases" value={t.open} hint={t.followUpsDue ? <span className="text-amber-700">{t.followUpsDue} follow-up(s) due</span> : "No follow-ups due"} icon={<HandCoins size={16} />} />
          <Stat label="Under recovery" value={inr(t.claimedOpen)} hint="Claimed, not yet received" tone="amber" />
          <Stat label="Recovered" value={inr(t.recovered)} tone="green" />
          <Stat label="Written off" value={inr(t.writtenOff)} tone={t.writtenOff ? "red" : "slate"} />
        </div>
      )}
      <div className="mb-3 inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
        {[["open", "Open"], ["", "All"], ["recovered", "Recovered"], ["written_off", "Written off"]].map(([v, l]) => (
          <button key={v} onClick={() => setStatus(v)} className={`rounded-md px-3 py-1 text-sm ${status === v ? "bg-indigo-600 text-white" : "text-slate-600"}`}>{l}</button>
        ))}
      </div>
      <div className="card overflow-x-auto">
        {!q.data?.rows.length ? (
          <Empty>{q.isLoading ? "Loading…" : <>No cases here. Select exceptions with a recoverable amount on the <Link to="/exceptions" className="text-indigo-600 underline">Exceptions</Link> page and choose <b>Create recovery case</b>.</>}</Empty>
        ) : (
          <table className="w-full">
            <thead><tr><th className="th">Case</th><th className="th">Gateway</th><th className="th">Status</th><th className="th text-right">Claim</th><th className="th text-right">Recovered</th><th className="th">Ticket</th><th className="th">Follow up</th><th className="th">Opened</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {q.data.rows.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="td"><Link to={`/recovery/${c.id}`} className="font-medium text-slate-800 hover:text-indigo-700">{c.number}</Link><div className="text-xs text-slate-500">{c.title} · {c._count.exceptions} item(s)</div></td>
                  <td className="td text-xs">{c.account?.name ?? (c.category === "customer" ? "Customer refunds" : "Multiple")}</td>
                  <td className="td"><CaseStatus s={c.status} /></td>
                  <td className="td text-right font-medium tabular-nums">{inr(c.claimAmount, true)}</td>
                  <td className="td text-right tabular-nums text-emerald-700">{c.recoveredAmount ? inr(c.recoveredAmount, true) : "—"}</td>
                  <td className="td text-xs">{c.ticketRef ?? <span className="text-slate-400">—</span>}</td>
                  <td className={`td whitespace-nowrap text-xs ${overdue(c.followUpAt) ? "font-medium text-amber-700" : ""}`}>{c.followUpAt ? fmtDate(c.followUpAt) : "—"}</td>
                  <td className="td whitespace-nowrap text-xs">{fmtDate(c.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

// ---------------- Detail ----------------
export function RecoveryCaseView() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["case", id], queryFn: () => api<Detail>(`/cases/${id}`) });
  const c = q.data;
  const refresh = () => qc.invalidateQueries();
  const [draft, setDraft] = useState({ subject: "", body: "" });
  const [meta, setMeta] = useState({ ticketRef: "", followUpAt: "" });
  const [modal, setModal] = useState<null | "recovered" | "note">(null);
  const [entry, setEntry] = useState({ amount: "", text: "" });
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!c) return;
    setDraft({ subject: c.subject ?? "", body: c.body ?? "" });
    setMeta({ ticketRef: c.ticketRef ?? "", followUpAt: c.followUpAt ? isoDay(new Date(c.followUpAt)) : "" });
  }, [c?.id, c?.updatedAt]);

  const update = useMutation({ mutationFn: (b: Record<string, unknown>) => patch(`/cases/${id}`, b), onSuccess: refresh });
  const aiDraft = useMutation({ mutationFn: () => post<RecoveryCase>(`/cases/${id}/draft`), onSuccess: refresh });
  const addEvent = useMutation({
    mutationFn: (b: Record<string, unknown>) => post(`/cases/${id}/events`, b),
    onSuccess: () => { setModal(null); setEntry({ amount: "", text: "" }); refresh(); },
  });

  if (!c) return q.error ? <ErrorText error={q.error} /> : null;
  const outstanding = Math.max(0, c.claimAmount - c.recoveredAmount);
  const closed = ["recovered", "written_off", "closed"].includes(c.status);
  const dirty = draft.subject !== (c.subject ?? "") || draft.body !== (c.body ?? "");
  const email = `Subject: ${draft.subject}\n\n${draft.body}`;
  const to = c.account?.supportEmail ?? "";

  return (
    <>
      <Link to="/recovery" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft size={14} /> All cases</Link>
      <PageHeader
        title={`${c.number} · ${c.title}`}
        subtitle={`${c.account?.name ?? (c.category === "customer" ? "Refunds owed to customers" : "Multiple gateways")} · opened ${fmtDate(c.createdAt)}${c.raisedAt ? ` · raised ${fmtDate(c.raisedAt)}` : ""}`}
        actions={<>
          <Link to={`/recovery/${c.id}/evidence`} className="btn-ghost"><FileText size={14} /> Evidence report</Link>
          <button className="btn-ghost" onClick={() => download(`/cases/${c.id}/evidence.csv`, `${c.number}-evidence.csv`)}><Download size={14} /> Evidence CSV</button>
        </>}
      />

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Claim" value={inr(c.claimAmount, true)} hint="Computed from your source records" />
        <Stat label="Recovered" value={inr(c.recoveredAmount, true)} tone="green" />
        <Stat label="Outstanding" value={inr(outstanding, true)} tone={outstanding > 0 ? "amber" : "slate"} />
        <div className="card p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Status</div>
          <select className="input mt-1" value={c.status} onChange={(e) => update.mutate({ status: e.target.value })} disabled={update.isPending}>
            {Object.entries(CASE_STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
      </div>
      <ErrorText error={update.error} />

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <div className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-semibold text-slate-900"><Bot size={18} className="text-indigo-600" /> Support ticket</h2>
              <div className="flex flex-wrap gap-2">
                <button className="btn-ghost" disabled={aiDraft.isPending} onClick={() => (!c.body || confirm("Replace the current draft?")) && aiDraft.mutate()}><Bot size={14} /> {aiDraft.isPending ? "Drafting…" : c.body ? "Redraft with AI" : "Draft with AI Recovery Assistant"}</button>
                {draft.body && <button className="btn-ghost" onClick={() => { navigator.clipboard.writeText(email); setCopied(true); setTimeout(() => setCopied(false), 1500); }}><Copy size={14} /> {copied ? "Copied" : "Copy"}</button>}
                {draft.body && to && <a className="btn-ghost" href={`mailto:${to}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`}><Mail size={14} /> Open in email</a>}
              </div>
            </div>
            <ErrorText error={aiDraft.error} />
            {c.draftWarnings && <p className="mt-3 flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800"><AlertTriangle size={16} className="mt-0.5 shrink-0" /> {c.draftWarnings}. Check these against the evidence before sending.</p>}
            {!c.body && !aiDraft.isPending ? (
              <p className="mt-3 text-sm text-slate-500">The assistant writes a ticket for {c.account?.name ?? "the gateway"} with every transaction ID, the expected and actual amounts, and a clear explanation, using only the figures in your imported records. You review it and send it from your own inbox.</p>
            ) : (
              <div className="mt-4 space-y-3">
                {to && <div className="text-xs text-slate-500">To: <span className="font-medium text-slate-700">{to}</span></div>}
                <Field label="Subject"><input className="input" value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} /></Field>
                <Field label="Message"><textarea className="input min-h-80 font-mono text-xs leading-relaxed" value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} /></Field>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-400">{c.draftEngine === "ai" ? "Drafted by the AI Recovery Assistant" : c.draftEngine === "template" ? "Drafted from a template (AI not configured)" : ""} · verify all figures against your statements before sending.</span>
                  <button className="btn-primary" disabled={!dirty || update.isPending} onClick={() => update.mutate({ subject: draft.subject, body: draft.body })}><Save size={14} /> Save</button>
                </div>
              </div>
            )}
            {c.explanation && <div className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-600"><div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">What happened</div><div className="whitespace-pre-wrap">{c.explanation}</div></div>}
          </div>

          <div className="card overflow-x-auto">
            <div className="px-5 pt-4"><h2 className="font-semibold text-slate-900">Issues in this case</h2></div>
            <table className="mt-2 w-full">
              <thead className="border-b border-slate-100"><tr><th className="th">Issue</th><th className="th">Status</th><th className="th text-right">Recoverable</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {c.exceptions.map((e) => (
                  <tr key={e.id} className="align-top">
                    <td className="td"><div className="text-xs font-medium uppercase tracking-wide text-slate-400">{EXCEPTION_LABEL[e.type] ?? e.type}</div><div className="font-medium text-slate-800">{e.title}</div><div className="text-xs text-slate-500">{e.detail}</div></td>
                    <td className="td"><Badge value={e.status} /></td>
                    <td className="td text-right font-medium tabular-nums">{inr(e.recoverable, true)}<div className="text-xs font-normal text-slate-400">{LEAKAGE_LABEL[e.leakage]}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-6">
          <div className="card space-y-3 p-5">
            <h2 className="font-semibold text-slate-900">Tracking</h2>
            <Field label="Gateway ticket reference"><input className="input" placeholder="e.g. RZP-TKT-48211" value={meta.ticketRef} onChange={(e) => setMeta({ ...meta, ticketRef: e.target.value })} /></Field>
            <Field label="Next follow-up"><input className="input" type="date" value={meta.followUpAt} onChange={(e) => setMeta({ ...meta, followUpAt: e.target.value })} disabled={closed} /></Field>
            <div className="flex flex-wrap justify-end gap-2">
              {c.status === "draft" && <button className="btn-ghost" onClick={() => update.mutate({ status: "raised", ticketRef: meta.ticketRef || null })}>Mark as raised</button>}
              <button className="btn-primary" disabled={update.isPending || (meta.ticketRef === (c.ticketRef ?? "") && meta.followUpAt === (c.followUpAt ? isoDay(new Date(c.followUpAt)) : ""))}
                onClick={() => update.mutate({ ticketRef: meta.ticketRef || null, followUpAt: meta.followUpAt || null })}><Save size={14} /> Save</button>
            </div>
            {overdue(c.followUpAt) && !closed && <p className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800"><CalendarClock size={14} /> Follow-up was due {fmtDate(c.followUpAt)}.</p>}
          </div>

          <div className="card p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-slate-900">Timeline</h2>
              <div className="flex gap-1">
                <button className="btn-ghost px-2" title="Add note" onClick={() => setModal("note")}><MessageSquarePlus size={14} /></button>
                {!closed && <button className="btn-ghost px-2" title="Log a follow-up" onClick={() => addEvent.mutate({ type: "follow_up" })}><CalendarClock size={14} /></button>}
                {outstanding > 0 && <button className="btn-primary py-1 text-xs" onClick={() => { setEntry({ amount: String(outstanding), text: "" }); setModal("recovered"); }}>Record recovery</button>}
              </div>
            </div>
            <ol className="mt-4 space-y-4 border-l border-slate-200 pl-4">
              {c.events.map((ev) => (
                <li key={ev.id} className="relative">
                  <span className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ${ev.type === "recovered" ? "bg-emerald-500" : ev.type === "raised" ? "bg-sky-500" : ev.type === "drafted" ? "bg-indigo-500" : "bg-slate-300"}`} />
                  <div className="text-sm text-slate-700">{ev.text}</div>
                  <div className="text-xs text-slate-400">{fmtTime(ev.createdAt)}{ev.author && ` · ${ev.author}`}</div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>

      <Modal open={!!modal} onClose={() => setModal(null)} title={modal === "recovered" ? "Record money received" : "Add a note"}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); addEvent.mutate(modal === "recovered" ? { type: "recovered", amount: Number(entry.amount), text: entry.text } : { type: "note", text: entry.text }); }}>
          {modal === "recovered" && <Field label="Amount received (₹)" hint={`Outstanding: ${inr(outstanding, true)}. Check the credit on your bank statement first.`}><input className="input" type="number" step="0.01" min="0.01" max={outstanding + 1} required value={entry.amount} onChange={(e) => setEntry({ ...entry, amount: e.target.value })} /></Field>}
          <Field label={modal === "recovered" ? "Reference (optional)" : "Note"}><textarea className="input min-h-20" required={modal === "note"} placeholder={modal === "recovered" ? "e.g. Adjusted in settlement setl_… on 12 Dec" : "e.g. Gateway asked for the bank statement page"} value={entry.text} onChange={(e) => setEntry({ ...entry, text: e.target.value })} /></Field>
          <ErrorText error={addEvent.error} />
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setModal(null)}>Cancel</button><button className="btn-primary" disabled={addEvent.isPending}>Save</button></div>
        </form>
      </Modal>
    </>
  );
}

// ---------------- Printable evidence report ----------------
type Evidence = {
  caseNumber: string; business: string; gateway: string | null; merchantId: string | null; category: string; claimAmount: number; status: string; ticketRef: string | null;
  createdAt: string; raisedAt: string | null; subject: string | null; explanation: string | null; recoveredAmount: number; supportEmail: string | null;
  issues: { type: string; title: string; detail: string; recoverable: number }[];
  transactions: { date: string; reference: string | null; orderId: string | null; utr: string | null; settlementId: string | null; kind: string; status: string; method: string | null; amount: number; fee: number; net: number; expectedFee: number | null }[];
  bankCredits: { date: string; amount: number; description: string | null; account: string }[];
};

export function EvidenceReport() {
  const { id } = useParams();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ["evidence", id], queryFn: () => api<Evidence>(`/cases/${id}/evidence`) });
  const d = q.data;
  if (!d) return q.error ? <ErrorText error={q.error} /> : null;
  const fees = d.transactions.some((t) => t.expectedFee !== null);
  return (
    <>
      <div className="no-print mb-4 flex items-center justify-between">
        <button className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800" onClick={() => nav(-1)}><ArrowLeft size={14} /> Back to case</button>
        <div className="flex gap-2">
          <button className="btn-ghost" onClick={() => download(`/cases/${id}/evidence.csv`, `${d.caseNumber}-evidence.csv`)}><Download size={14} /> CSV</button>
          <button className="btn-primary" onClick={() => window.print()}><Printer size={14} /> Print / save as PDF</button>
        </div>
      </div>
      <div className="card mx-auto max-w-5xl p-8 text-sm print:border-0 print:shadow-none">
        <div className="flex items-start justify-between border-b border-slate-200 pb-4">
          <div>
            <div className="text-xs uppercase tracking-wider text-slate-400">Settlement discrepancy evidence</div>
            <h1 className="mt-1 text-xl font-semibold text-slate-900">{d.caseNumber} · {d.business}</h1>
            <div className="mt-1 text-slate-600">{d.gateway ?? (d.category === "customer" ? "Customer refunds" : "Multiple gateways")}{d.merchantId && ` · MID ${d.merchantId}`}{d.ticketRef && ` · Ticket ${d.ticketRef}`}</div>
          </div>
          <div className="text-right">
            <div className="text-xs text-slate-400">Amount claimed</div>
            <div className="text-2xl font-semibold tabular-nums text-slate-900">{inr(d.claimAmount, true)}</div>
            <div className="text-xs text-slate-400">Prepared {fmtDate(new Date())}</div>
          </div>
        </div>

        {d.explanation && <section className="mt-5"><h2 className="font-semibold text-slate-900">Summary</h2><p className="mt-1 whitespace-pre-wrap text-slate-700">{d.explanation}</p></section>}

        <section className="mt-5">
          <h2 className="font-semibold text-slate-900">Issues</h2>
          <table className="mt-2 w-full">
            <thead><tr><th className="th">Type</th><th className="th">Description</th><th className="th text-right">Amount</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {d.issues.map((i, n) => <tr key={n} className="align-top"><td className="td whitespace-nowrap text-xs">{EXCEPTION_LABEL[i.type] ?? i.type}</td><td className="td"><div className="font-medium">{i.title}</div><div className="text-xs text-slate-500">{i.detail}</div></td><td className="td text-right tabular-nums">{inr(i.recoverable, true)}</td></tr>)}
              <tr><td className="td" colSpan={2}><b>Total</b></td><td className="td text-right font-semibold tabular-nums">{inr(d.claimAmount, true)}</td></tr>
            </tbody>
          </table>
        </section>

        <section className="mt-5">
          <h2 className="font-semibold text-slate-900">Gateway transactions ({d.transactions.length})</h2>
          <table className="mt-2 w-full text-xs">
            <thead><tr><th className="th">Date</th><th className="th">Payment ID</th><th className="th">Order</th><th className="th">Type</th><th className="th text-right">Amount</th><th className="th text-right">Fee + GST</th>{fees && <th className="th text-right">Expected fee</th>}<th className="th text-right">Net</th><th className="th">Settlement / UTR</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {d.transactions.map((t, n) => (
                <tr key={n}>
                  <td className="td whitespace-nowrap">{fmtDate(t.date)}</td><td className="td font-mono">{t.reference}</td><td className="td">{t.orderId}</td>
                  <td className="td">{t.kind}{t.method && ` · ${t.method}`}{t.status !== "success" && ` · ${t.status}`}</td>
                  <td className="td text-right tabular-nums">{inr(t.amount, true)}</td><td className="td text-right tabular-nums">{inr(t.fee, true)}</td>
                  {fees && <td className={`td text-right tabular-nums ${t.expectedFee !== null && t.fee - t.expectedFee > 0.5 ? "font-semibold text-red-600" : ""}`}>{t.expectedFee === null ? "—" : inr(t.expectedFee, true)}</td>}
                  <td className="td text-right tabular-nums">{inr(t.net, true)}</td><td className="td font-mono">{t.settlementId}{t.utr && <div>{t.utr}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {d.bankCredits.length > 0 && (
          <section className="mt-5">
            <h2 className="font-semibold text-slate-900">Bank credits</h2>
            <table className="mt-2 w-full text-xs">
              <thead><tr><th className="th">Date</th><th className="th">Account</th><th className="th">Narration</th><th className="th text-right">Amount</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{d.bankCredits.map((b, n) => <tr key={n}><td className="td whitespace-nowrap">{fmtDate(b.date)}</td><td className="td">{b.account}</td><td className="td font-mono">{b.description}</td><td className="td text-right tabular-nums">{inr(b.amount, true)}</td></tr>)}</tbody>
            </table>
          </section>
        )}
        <p className="mt-6 border-t border-slate-200 pt-3 text-xs text-slate-400">Figures are taken from the gateway settlement reports and bank statements imported by {d.business}. Generated with SettleSense; verify against the source records.</p>
      </div>
    </>
  );
}
