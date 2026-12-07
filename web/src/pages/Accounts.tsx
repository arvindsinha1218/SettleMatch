import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CreditCard, Landmark, Pencil, Plus, Trash2 } from "lucide-react";
import { api, del, fmtDate, post, put, PROVIDERS, type Account } from "../lib/api";
import { Badge, Empty, ErrorText, Field, Modal, PageHeader } from "../components/ui";

type Form = { id?: string; kind: "bank" | "gateway"; name: string; provider: string; identifier: string; settlesToId: string };
const blank = (kind: "bank" | "gateway"): Form => ({ kind, name: "", provider: PROVIDERS[kind][0][0], identifier: "", settlesToId: "" });

export default function Accounts() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["accounts"], queryFn: () => api<Account[]>("/accounts") });
  const [form, setForm] = useState<Form | null>(null);
  const save = useMutation({
    mutationFn: (f: Form) => (f.id ? put(`/accounts/${f.id}`, f) : post("/accounts", { ...f, settlesToId: f.settlesToId || null })),
    onSuccess: () => { setForm(null); qc.invalidateQueries(); },
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/accounts/${id}`), onSuccess: () => qc.invalidateQueries() });
  const banks = q.data?.filter((a) => a.kind === "bank") ?? [];
  const gateways = q.data?.filter((a) => a.kind === "gateway") ?? [];

  const section = (title: string, kind: "bank" | "gateway", list: Account[]) => (
    <div className="card">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900">{kind === "bank" ? <Landmark size={16} /> : <CreditCard size={16} />} {title}</h2>
        <button className="btn-ghost" onClick={() => setForm(blank(kind))}><Plus size={14} /> Add</button>
      </div>
      {list.length === 0 ? <Empty>{kind === "bank" ? "Add the current accounts your gateways settle into." : "Add each gateway merchant account and choose which bank account it settles into."}</Empty> : (
        <table className="w-full">
          <thead><tr><th className="th">Name</th><th className="th">Provider</th>{kind === "gateway" && <th className="th">Settles into</th>}<th className="th text-right">Transactions</th><th className="th">Data covers</th><th className="th" /></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {list.map((a) => (
              <tr key={a.id}>
                <td className="td"><div className="font-medium text-slate-800">{a.name}</div>{a.identifier && <div className="text-xs text-slate-400">{a.identifier}</div>}</td>
                <td className="td capitalize">{PROVIDERS[a.kind].find(([v]) => v === a.provider)?.[1] ?? a.provider}</td>
                {kind === "gateway" && <td className="td">{a.settlesTo?.name ?? <span className="text-amber-600">Any bank account</span>}</td>}
                <td className="td text-right tabular-nums">{a.txnCount.toLocaleString("en-IN")}<div className="text-xs text-slate-400">{a.matchedCount.toLocaleString("en-IN")} matched</div></td>
                <td className="td text-xs text-slate-500">{a.firstDate ? `${fmtDate(a.firstDate)} – ${fmtDate(a.lastDate)}` : "No imports yet"}</td>
                <td className="td text-right whitespace-nowrap">
                  <button className="btn-ghost px-2" title="Edit" onClick={() => setForm({ id: a.id, kind: a.kind, name: a.name, provider: a.provider, identifier: a.identifier ?? "", settlesToId: a.settlesToId ?? "" })}><Pencil size={14} /></button>{" "}
                  <button className="btn-danger px-2" title="Delete" onClick={() => confirm(`Delete ${a.name} and its ${a.txnCount} imported transactions? This cannot be undone.`) && remove.mutate(a.id)}><Trash2 size={14} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );

  return (
    <>
      <PageHeader title="Banks & gateways" subtitle="Link each gateway to the bank account it pays out to. Matching only looks for that gateway's settlements in that account." />
      <ErrorText error={remove.error} />
      <div className="space-y-6">
        {section("Bank accounts", "bank", banks)}
        {section("Payment gateways", "gateway", gateways)}
      </div>

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? "Edit account" : form?.kind === "bank" ? "Add bank account" : "Add payment gateway"}>
        {form && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(form); }}>
            <div className="flex gap-2"><Badge value={form.kind} /></div>
            <Field label="Provider">
              <select className="input" value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
                {PROVIDERS[form.kind].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
            <Field label="Display name"><input className="input" required placeholder={form.kind === "bank" ? "HDFC Current ··4521" : "Razorpay – Website"} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label={form.kind === "bank" ? "Last 4 digits (optional)" : "Merchant ID (optional)"}><input className="input" value={form.identifier} onChange={(e) => setForm({ ...form, identifier: e.target.value })} /></Field>
            {form.kind === "gateway" && (
              <Field label="Settles into" hint="Settlements are only matched against credits in this account.">
                <select className="input" value={form.settlesToId} onChange={(e) => setForm({ ...form, settlesToId: e.target.value })}>
                  <option value="">Any bank account</option>
                  {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </Field>
            )}
            <ErrorText error={save.error} />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="btn-ghost" onClick={() => setForm(null)}>Cancel</button>
              <button className="btn-primary" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
