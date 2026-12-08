import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { auth, post } from "../lib/api";
import { ErrorText, Field } from "../components/ui";
import { Logo } from "../components/Layout";

export default function Login({ mode }: { mode: "login" | "register" }) {
  const nav = useNavigate();
  const dev = mode === "login" && import.meta.env.DEV;
  const [f, setF] = useState({ business: "", name: "", email: dev ? "owner@settlematch.dev" : "", password: dev ? "Owner@12345" : "" });
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const res = await post<{ token: string }>(mode === "login" ? "/auth/login" : "/auth/register", f);
      auth.set(res.token);
      nav(mode === "register" ? "/accounts" : "/");
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden flex-col justify-between bg-indigo-700 p-10 text-white lg:flex">
        <div className="flex items-center gap-2 text-lg font-semibold"><Logo className="bg-white/15" /> SettleSense</div>
        <div>
          <h1 className="text-3xl font-semibold leading-tight">Find every missing rupee. Recover every settlement.</h1>
          <ul className="mt-6 space-y-2 text-indigo-100">
            <li>• Reconcile gateway reports against bank statements</li>
            <li>• Catch missing settlements, duplicates and delays</li>
            <li>• Flag MDR and GST overcharges against your contract</li>
            <li>• AI explanations and evidence for every mismatch</li>
            <li>• Track recovery cases until the money is back</li>
          </ul>
        </div>
        <div className="text-sm text-indigo-200">From ₹2,999/month · 14-day free trial · read-only CSV/Excel imports</div>
      </div>
      <div className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-4">
          <h2 className="text-xl font-semibold text-slate-900">{mode === "login" ? "Sign in" : "Create your workspace"}</h2>
          {mode === "register" && (
            <>
              <Field label="Business name"><input className="input" required value={f.business} onChange={set("business")} /></Field>
              <Field label="Your name"><input className="input" required value={f.name} onChange={set("name")} /></Field>
            </>
          )}
          <Field label="Work email"><input className="input" type="email" required value={f.email} onChange={set("email")} /></Field>
          <Field label="Password" hint={mode === "register" ? "At least 8 characters" : undefined}><input className="input" type="password" required minLength={mode === "register" ? 8 : 1} value={f.password} onChange={set("password")} /></Field>
          <ErrorText error={err} />
          <button className="btn-primary w-full py-2" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Sign in" : "Start free trial"}</button>
          <p className="text-center text-sm text-slate-500">
            {mode === "login" ? <>New here? <Link className="text-indigo-700 hover:underline" to="/signup">Create an account</Link></> : <>Have an account? <Link className="text-indigo-700 hover:underline" to="/login">Sign in</Link></>}
          </p>
          {dev && <p className="text-center text-xs text-slate-400">Seed login is pre-filled (local data).</p>}
          <p className="text-center text-sm"><Link className="text-slate-500 hover:underline" to="/">← Back to home</Link></p>
        </form>
      </div>
    </div>
  );
}
