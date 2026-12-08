import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, put } from "../lib/api";
import { ErrorText, Field, PageHeader } from "../components/ui";

type S = { name: string; amountTolerance: number; settlementDays: number; dateWindowDays: number; duplicateWindowMin: number; feeTolerancePct: number };

export default function Settings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["settings"], queryFn: () => api<S>("/settings") });
  const [f, setF] = useState<S | null>(null);
  useEffect(() => { if (q.data) setF(q.data); }, [q.data]);
  const save = useMutation({ mutationFn: (s: S) => put<{ matchRate: number; openExceptions: number }>("/settings", s), onSuccess: () => qc.invalidateQueries() });
  if (!f) return null;
  const num = (k: keyof S) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) });

  return (
    <>
      <PageHeader title="Settings" subtitle="Matching rules. Saving re-runs reconciliation with the new values." />
      <form className="card max-w-2xl space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); save.mutate(f); }}>
        <Field label="Business name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Amount tolerance (₹)" hint="A settlement within this much of the expected amount still counts as an exact match."><input className="input" type="number" step="0.01" min={0} value={f.amountTolerance} onChange={num("amountTolerance")} /></Field>
          <Field label="Default settlement cycle (T + business days)" hint="Used for gateways without their own cycle. Late payouts are flagged as delayed, overdue ones as missing."><input className="input" type="number" min={0} max={30} value={f.settlementDays} onChange={num("settlementDays")} /></Field>
          <Field label="Bank credit lag window (days)" hint="Extra days a bank credit may arrive after the expected date (weekends, bank holidays)."><input className="input" type="number" min={0} max={30} value={f.dateWindowDays} onChange={num("dateWindowDays")} /></Field>
          <Field label="Duplicate window (minutes)" hint="Same customer and amount within this window counts as a possible duplicate."><input className="input" type="number" min={1} max={1440} value={f.duplicateWindowMin} onChange={num("duplicateWindowMin")} /></Field>
          <Field label="Fee tolerance (%)" hint="Fees up to this much above the contracted MDR + GST (or ₹0.50, whichever is higher) are not flagged."><input className="input" type="number" step="0.5" min={0} max={100} value={f.feeTolerancePct} onChange={num("feeTolerancePct")} /></Field>
        </div>
        <ErrorText error={save.error} />
        {save.data && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Saved and re-reconciled: match rate {save.data.matchRate}%, {save.data.openExceptions} open exceptions.</p>}
        <div className="flex justify-end"><button className="btn-primary" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save & re-run"}</button></div>
      </form>
    </>
  );
}
