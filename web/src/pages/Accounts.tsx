import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CreditCard, Landmark, Pencil, Plus, Trash2 } from "lucide-react";
import { api, del, fmtDate, METHODS, post, put, PROVIDERS, type Account } from "../lib/api";
import { Badge, Empty, ErrorText, Field, Modal, PageHeader } from "../components/ui";

type Form = {
  id?: string; kind: "bank" | "gateway"; name: string; provider: string; identifier: string; settlesToId: string;
  mdrRate: string; mdrRates: Record<string, string>; gstOnFee: string; settlementDays: string; supportEmail: string;
};
const blank = (kind: "bank" | "gateway"): Form => ({ kind, name: "", provider: PROVIDERS[kind][0][0], identifier: "", settlesToId: "", mdrRate: "", mdrRates: {}, gstOnFee: "18", settlementDays: "", supportEmail: "" });
const toForm = (a: Account): Form => {
  const rates: Record<string, number> = (() => { try { return JSON.parse(a.mdrRates || "{}"); } catch { return {}; } })();
  return {
    id: a.id, kind: a.kind, name: a.name, provider: a.provider, identifier: a.identifier ?? "", settlesToId: a.settlesToId ?? "",
    mdrRate: a.mdrRate?.toString() ?? "", mdrRates: Object.fromEntries(Object.entries(rates).map(([k, v]) => [k, String(v)])), gstOnFee: String(a.gstOnFee ?? 18),
    settlementDays: a.settlementDays?.toString() ?? "", supportEmail: a.supportEmail ?? "",
  };
};
const num = (s: string) => (s.trim() === "" ? null : Number(s));
const toBody = (f: Form) => ({
  kind: f.kind, name: f.name, provider: f.provider, identifier: f.identifier || null, settlesToId: f.settlesToId || null,
  ...(f.kind === "gateway" ? {
    mdrRate: num(f.mdrRate), gstOnFee: num(f.gstOnFee) ?? 18, settlementDays: num(f.settlementDays), supportEmail: f.supportEmail || null,
    mdrRates: Object.fromEntries(Object.entries(f.mdrRates).filter(([, v]) => v.trim() !== "").map(([k, v]) => [k, Number(v)])),
  } : {}),
});
const ratesLabel = (a: Account) => {
  const r: Record<string, number> = (() => { try { return JSON.parse(a.mdrRates || "{}"); } catch { return {}; } })();
  const extra = Object.entries(r).map(([k, v]) => `${k} ${v}%`).join(", ");
  return a.mdrRate === null && !extra ? null : `${a.mdrRate ?? "—"}%${extra ? ` (${extra})` : ""} + ${a.gstOnFee}% GST`;
};

export default function Accounts() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["accounts"], queryFn: () => api<Account[]>("/accounts") });
  const [form, setForm] = useState<Form | null>(null);
  const save = useMutation({
    mutationFn: (f: Form) => (f.id ? put(`/accounts/${f.id}`, toBody(f)) : post("/accounts", toBody(f))),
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
          <thead><tr><th className="th">Name</th><th className="th">Provider</th>{kind === "gateway" && <><th className="th">Settles into</th><th className="th">Contract</th></>}<th className="th text-right">Transactions</th><th className="th">Data covers</th><th className="th" /></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {list.map((a) => (
              <tr key={a.id}>
                <td className="td"><div className="font-medium text-slate-800">{a.name}</div>{a.identifier && <div className="text-xs text-slate-400">{a.identifier}</div>}</td>
                <td className="td capitalize">{PROVIDERS[a.kind].find(([v]) => v === a.provider)?.[1] ?? a.provider}</td>
                {kind === "gateway" && <>
                  <td className="td">{a.settlesTo?.name ?? <span className="text-amber-600">Any bank account</span>}</td>
                  <td className="td text-xs">{ratesLabel(a) ?? <span className="text-amber-600">MDR not set: fee checks off</span>}<div className="text-slate-400">T+{a.settlementDays ?? "default"} business days</div></td>
                </>}
                <td className="td text-right tabular-nums">{a.txnCount.toLocaleString("en-IN")}<div className="text-xs text-slate-400">{a.matchedCount.toLocaleString("en-IN")} matched</div></td>
                <td className="td text-xs text-slate-500">{a.firstDate ? `${fmtDate(a.firstDate)} – ${fmtDate(a.lastDate)}` : "No imports yet"}</td>
                <td className="td text-right whitespace-nowrap">
                  <button className="btn-ghost px-2" title="Edit" onClick={() => setForm(toForm(a))}><Pencil size={14} /></button>{" "}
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
            {form.kind === "gateway" && (
              <div className="space-y-3 rounded-lg border border-slate-200 p-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Contract terms (for fee and delay checks)</div>
                <div className="grid grid-cols-3 gap-3">
                  <Field label="MDR (%)"><input className="input" type="number" step="0.01" min={0} max={10} placeholder="2.00" value={form.mdrRate} onChange={(e) => setForm({ ...form, mdrRate: e.target.value })} /></Field>
                  <Field label="GST on fee (%)"><input className="input" type="number" step="0.01" min={0} max={30} value={form.gstOnFee} onChange={(e) => setForm({ ...form, gstOnFee: e.target.value })} /></Field>
                  <Field label="Settles T +"><input className="input" type="number" min={0} max={30} placeholder="default" value={form.settlementDays} onChange={(e) => setForm({ ...form, settlementDays: e.target.value })} /></Field>
                </div>
                <Field label="MDR by payment method (optional)" hint="Leave blank to use the MDR above. UPI is often 0%.">
                  <div className="grid grid-cols-5 gap-2">
                    {METHODS.map((m) => (
                      <label key={m} className="text-xs text-slate-500"><span>{({ card: "Card", upi: "UPI", netbanking: "Netbanking", wallet: "Wallet", emi: "EMI" } as Record<string, string>)[m]}</span>
                        <input className="input mt-0.5 px-2" type="number" step="0.01" min={0} max={10} value={form.mdrRates[m] ?? ""} onChange={(e) => setForm({ ...form, mdrRates: { ...form.mdrRates, [m]: e.target.value } })} />
                      </label>
                    ))}
                  </div>
                </Field>
                <Field label="Gateway support email (optional)" hint="Used as the recipient when you open a recovery ticket in your email app."><input className="input" type="email" value={form.supportEmail} onChange={(e) => setForm({ ...form, supportEmail: e.target.value })} /></Field>
              </div>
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
