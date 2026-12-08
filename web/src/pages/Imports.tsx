import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, FileSpreadsheet, Trash2, Upload } from "lucide-react";
import { api, del, download, fmtDate, fmtTime, inr, post, type Account } from "../lib/api";
import { Badge, Empty, ErrorText, Field, PageHeader } from "../components/ui";
import { isExcel, xlsxToCsv } from "../lib/excel";

const FIELD_LABEL: Record<string, string> = {
  date: "Date", description: "Narration / description", reference: "Reference / payment ID", amount: "Amount", credit: "Credit / deposit", debit: "Debit / withdrawal",
  fee: "Fee", tax: "GST on fee", net: "Net amount", type: "Type (payment / refund)", status: "Status", utr: "Settlement UTR", settlementId: "Settlement ID", orderId: "Order ID", customer: "Customer", method: "Payment method",
};
const FORMAT_LABEL: Record<string, string> = { razorpay: "Razorpay settlement report", cashfree: "Cashfree payments report", payu: "PayU transactions", stripe: "Stripe balance report", bank_statement: "Bank statement", generic: "Generic CSV" };

type Preview = {
  mismatch: string | null;
  format: string; headers: string[]; mapping: Record<string, string>; totalRows: number; parsedRows: number; errors: { line: number; message: string }[];
  sample: { date: string; direction: string; amount: number; fee: number; net: number; kind: string; status: string; reference: string | null; utr: string | null; description: string | null; orderId: string | null }[];
  summary: { credits: number; creditAmount: number; debits: number; debitAmount: number; from: string | null; to: string | null };
};
type ImportRow = { id: string; fileName: string; format: string; rowCount: number; inserted: number; skipped: number; periodFrom: string; periodTo: string; createdAt: string; account: { name: string; kind: string } };

export default function Imports() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: () => api<Account[]>("/accounts") });
  const list = useQuery({ queryKey: ["imports"], queryFn: () => api<ImportRow[]>("/imports") });
  const samples = useQuery({ queryKey: ["samples"], queryFn: () => api<{ name: string; account: string; size: number }[]>("/imports/samples") });
  const [accountId, setAccountId] = useState("");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [mapping, setMapping] = useState<Record<string, string> | undefined>();
  const [done, setDone] = useState<any>(null);

  const preview = useMutation({ mutationFn: (m?: Record<string, string>) => post<Preview>("/imports/preview", { accountId, text: file!.text, mapping: m }), onSuccess: (p) => setMapping(p.mapping) });
  const commit = useMutation({
    mutationFn: () => post("/imports", { accountId, fileName: file!.name, text: file!.text, mapping }),
    onSuccess: (r) => { setDone(r); setFile(null); preview.reset(); qc.invalidateQueries(); },
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/imports/${id}`), onSuccess: () => qc.invalidateQueries() });

  const [readErr, setReadErr] = useState<unknown>(null);
  async function pick(f: File | undefined) {
    if (!f) return;
    setDone(null); setReadErr(null);
    try {
      // Excel files are converted to CSV in the browser; the server only ever sees CSV text.
      const text = isExcel(f.name) ? await xlsxToCsv(f) : await f.text();
      setFile({ name: f.name, text });
      setMapping(undefined);
    } catch {
      setReadErr(new Error(`Could not read ${f.name}. Save it as .xlsx or .csv and try again.`));
    }
  }
  // Preview as soon as both the file and the account are chosen.
  const ready = !!file && !!accountId;
  useEffect(() => { if (ready) preview.mutate(undefined); }, [file, accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  const p = preview.data;
  const account = accounts.data?.find((a) => a.id === accountId);

  if (accounts.data && accounts.data.length === 0) {
    return (<><PageHeader title="Import statements" /><div className="card p-8 text-center text-sm text-slate-600">First <Link to="/accounts" className="font-medium text-indigo-600 hover:underline">add your bank accounts and gateways</Link>, then import their CSV exports here.</div></>);
  }

  return (
    <>
      <PageHeader title="Import statements" subtitle="Upload a bank statement or a gateway settlement report (CSV or Excel). Columns are detected automatically and rows imported before are skipped." />

      {done && (
        <div className="card mb-6 flex flex-wrap items-center justify-between gap-3 border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-center gap-3 text-sm text-emerald-900">
            <CheckCircle2 className="text-emerald-600" />
            <div><b>{done.import.inserted.toLocaleString("en-IN")} transactions imported</b>{done.import.skipped ? `, ${done.import.skipped} already imported earlier and skipped` : ""}.
              {done.run && <> Match rate is now <b>{done.run.matchRate}%</b> with {done.run.openExceptions} open exceptions.</>}</div>
          </div>
          <div className="flex gap-2"><button className="btn-ghost" onClick={() => nav("/settlements")}>View settlements</button><button className="btn-primary" onClick={() => nav("/exceptions")}>Review exceptions</button></div>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="card space-y-4 p-5 xl:col-span-2">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="1. Account">
              <select className="input" value={accountId} onChange={(e) => { setAccountId(e.target.value); preview.reset(); setMapping(undefined); }}>
                <option value="">Choose bank account or gateway…</option>
                <optgroup label="Bank accounts">{accounts.data?.filter((a) => a.kind === "bank").map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>
                <optgroup label="Payment gateways">{accounts.data?.filter((a) => a.kind === "gateway").map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>
              </select>
            </Field>
            <Field label="2. CSV or Excel file">
              <label className="input flex cursor-pointer items-center gap-2 text-slate-500 hover:bg-slate-50">
                <FileSpreadsheet size={16} /> <span className="truncate">{file?.name ?? "Choose a .csv or .xlsx export…"}</span>
                <input type="file" accept=".csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => { preview.reset(); pick(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
            </Field>
          </div>
          <p className="text-xs text-slate-500">Excel (.xlsx) files are read in your browser; the first sheet is imported. Older .xls files: open them and use <i>Save as → .xlsx or CSV</i>. Statement preambles and footers (account details, opening balance, totals) are skipped automatically.</p>
          <ErrorText error={readErr} />
          <ErrorText error={preview.error} />

          {p && (
            <div className="space-y-4 border-t border-slate-100 pt-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge value={account?.kind ?? "bank"} />
                <span className="font-medium text-slate-800">Detected: {FORMAT_LABEL[p.format] ?? p.format}</span>
                <span className="text-slate-500">· {p.parsedRows.toLocaleString("en-IN")} of {p.totalRows.toLocaleString("en-IN")} rows read · {fmtDate(p.summary.from)} – {fmtDate(p.summary.to)}</span>
              </div>
              {p.mismatch && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{p.mismatch}</p>}
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">Credits</div><div className="font-semibold tabular-nums">{p.summary.credits} · {inr(p.summary.creditAmount)}</div></div>
                <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">Debits</div><div className="font-semibold tabular-nums">{p.summary.debits} · {inr(p.summary.debitAmount)}</div></div>
              </div>
              {p.errors.length > 0 && (
                <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                  <b>{p.errors.length} row(s) could not be read</b> and will be skipped:
                  <ul className="mt-1 list-disc pl-5">{p.errors.slice(0, 5).map((e, i) => <li key={i}>Line {e.line}: {e.message}</li>)}</ul>
                </div>
              )}
              <details className="rounded-lg border border-slate-200">
                <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-slate-700">3. Column mapping {p.errors.some((e) => e.message.includes("map it")) && <span className="text-red-600">· needs attention</span>}</summary>
                <div className="grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3">
                  {Object.keys(FIELD_LABEL).map((f) => (
                    <Field key={f} label={FIELD_LABEL[f]}>
                      <select className="input" value={mapping?.[f] ?? ""} onChange={(e) => { const m = { ...mapping, [f]: e.target.value }; setMapping(m); preview.mutate(m); }}>
                        <option value="">—</option>
                        {p.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                      </select>
                    </Field>
                  ))}
                </div>
              </details>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full">
                  <thead className="bg-slate-50"><tr><th className="th">Date</th><th className="th">Type</th><th className="th">Reference / narration</th><th className="th">UTR</th><th className="th text-right">Amount</th><th className="th text-right">Net</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {p.sample.map((r, i) => (
                      <tr key={i}>
                        <td className="td whitespace-nowrap">{fmtTime(r.date)}</td>
                        <td className="td"><span className="capitalize">{r.kind}</span>{r.status !== "success" && <> <Badge value={r.status} /></>}</td>
                        <td className="td max-w-xs truncate text-xs">{r.reference ?? r.description ?? "—"}</td>
                        <td className="td text-xs text-slate-500">{r.utr ?? "—"}</td>
                        <td className={`td text-right tabular-nums ${r.direction === "credit" ? "text-emerald-700" : "text-red-600"}`}>{r.direction === "credit" ? "+" : "−"}{inr(r.amount, true)}</td>
                        <td className="td text-right tabular-nums">{inr(r.net, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ErrorText error={commit.error} />
              <div className="flex justify-end gap-2">
                <button className="btn-ghost" onClick={() => { setFile(null); preview.reset(); }}>Cancel</button>
                <button className="btn-primary" disabled={commit.isPending || !p.parsedRows || !!p.mismatch} onClick={() => commit.mutate()}><Upload size={14} /> {commit.isPending ? "Importing & reconciling…" : `Import ${p.parsedRows.toLocaleString("en-IN")} rows & reconcile`}</button>
              </div>
            </div>
          )}
          {!p && ready && preview.isPending && <p className="text-sm text-slate-500">Reading file…</p>}
        </div>

        <div className="card p-5">
          <h2 className="font-semibold text-slate-900">Sample files</h2>
          <p className="mt-1 text-xs text-slate-500">A month of realistic exports with planted issues: a missing settlement, a short payout, duplicate charges and more. Use them to try the importer.</p>
          <ul className="mt-3 divide-y divide-slate-100">
            {samples.data?.map((s) => (
              <li key={s.name} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0"><div className="truncate text-sm text-slate-700">{s.name}</div><div className="text-xs text-slate-400">{(s.size / 1024).toFixed(0)} KB</div></div>
                <button className="btn-ghost shrink-0 px-2" onClick={() => download(`/imports/samples/${encodeURIComponent(s.name)}`, s.name)} title="Download"><Download size={14} /></button>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="card mt-6 overflow-x-auto">
        <div className="px-5 pt-4"><h2 className="font-semibold text-slate-900">Import history</h2></div>
        {list.data?.length === 0 ? <Empty>No imports yet.</Empty> : (
          <table className="mt-2 w-full">
            <thead className="border-b border-slate-100"><tr><th className="th">File</th><th className="th">Account</th><th className="th">Format</th><th className="th">Period</th><th className="th text-right">Rows</th><th className="th">Imported</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {list.data?.map((i) => (
                <tr key={i.id}>
                  <td className="td max-w-xs truncate font-medium text-slate-800">{i.fileName}</td>
                  <td className="td">{i.account.name}</td>
                  <td className="td text-xs">{FORMAT_LABEL[i.format] ?? i.format}</td>
                  <td className="td whitespace-nowrap text-xs">{fmtDate(i.periodFrom)} – {fmtDate(i.periodTo)}</td>
                  <td className="td text-right tabular-nums">{i.inserted.toLocaleString("en-IN")}{i.skipped > 0 && <div className="text-xs text-slate-400">{i.skipped} skipped</div>}</td>
                  <td className="td whitespace-nowrap text-xs text-slate-500">{fmtTime(i.createdAt)}</td>
                  <td className="td text-right"><button className="btn-danger px-2" title="Delete import" onClick={() => confirm(`Delete ${i.fileName} and its ${i.inserted} transactions? Matching will re-run.`) && remove.mutate(i.id)}><Trash2 size={14} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
