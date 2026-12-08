/**
 * AI Recovery Assistant (Claude). It writes explanations and support-ticket drafts from figures the engine
 * already computed from source records. It never computes money itself, and every rupee figure in its output
 * is checked against the evidence. Without credentials (or on any failure) deterministic templates are used.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

export const MODEL = "claude-opus-5-5";

let client: Anthropic | null = null;
let disabledUntil = 0;

function hasCredentials() {
  return Boolean(
    process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE ||
      fs.existsSync(path.join(os.homedir(), ".config", "anthropic")),
  );
}

/** AI runs when credentials exist, unless AI_ASSISTANT=templates or a recent call failed on credentials. */
export function aiEnabled() {
  return process.env.AI_ASSISTANT !== "templates" && hasCredentials() && Date.now() > disabledUntil;
}

function getClient() {
  // Resolves ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, or an `ant auth login` profile.
  client ??= new Anthropic();
  return client;
}

function handleAiError(err: unknown, where: string) {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError || (err instanceof Error && /credentials|api key|apiKey/i.test(err.message))) {
    disabledUntil = Date.now() + 10 * 60_000;
    console.warn(`[ai] ${where}: no usable Anthropic credentials — using templates for 10 min`);
  } else if (err instanceof Anthropic.RateLimitError) {
    console.warn(`[ai] ${where}: rate limited — using templates`);
  } else {
    console.error(`[ai] ${where}:`, err instanceof Error ? err.message : err);
  }
}

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ---------------- Verification ----------------

/** Every ₹ / Rs / INR figure in `text` must equal (±₹1) a figure from the evidence, or a sum/difference of two. Returns the ones that don't. */
export function unverifiedFigures(text: string, known: number[]) {
  const figures = [...text.matchAll(/(?:₹|Rs\.?|INR)\s?([\d,]+(?:\.\d{1,2})?)/gi)].map((m) => Number(m[1].replace(/,/g, ""))).filter((n) => !isNaN(n) && n > 0);
  const base = [...new Set(known.filter((n) => n > 0).map((n) => Math.round(n * 100) / 100))];
  const derived = new Set<number>(base);
  if (base.length <= 400) for (let i = 0; i < base.length; i++) for (let j = i; j < base.length; j++) { derived.add(Math.round((base[i] + base[j]) * 100) / 100); derived.add(Math.round(Math.abs(base[i] - base[j]) * 100) / 100); }
  const ok = (n: number) => [...derived].some((k) => Math.abs(k - n) <= 1);
  return [...new Set(figures.filter((n) => !ok(n)))];
}

// ---------------- Exception explanations ----------------

export type ExceptionContext = {
  type: string; title: string; detail: string; amount: number; recoverable: number; leakage: string; severity: string;
  account: string | null;
  transactions: { date: string; account: string; kind: string; status: string; reference: string | null; orderId: string | null; utr: string | null; amount: number; fee: number; net: number; method: string | null; description: string | null }[];
};

const NEXT_STEPS: Record<string, string> = {
  missing_settlement: "Ask the gateway for the payout status and the UTR it was sent under, check whether it was credited to another bank account, and raise a recovery case if it was never paid.",
  amount_mismatch: "Download the gateway's settlement breakup for this UTR and compare deductions (fees, refunds, chargebacks, holds, adjustments). Claim any unexplained shortfall.",
  fee_discrepancy: "Compare the charged MDR with your signed rate card for these payment methods. If the contract applies, raise a case for the excess fees and GST.",
  delayed_settlement: "Note the delay against the gateway's settlement SLA. Repeated delays are worth raising with your account manager; check whether funds were on hold.",
  duplicate_payment: "Confirm with the customer and the order system. Refund the extra payment from the gateway dashboard and record the refund ID.",
  failed_but_settled: "Ask the gateway whether the customer was charged. If funds were settled, either fulfil the order or refund the customer.",
  refund: "Check the refund was approved and matches the original payment. For chargebacks, submit evidence before the gateway's deadline.",
  failed_transaction: "No money moved. Follow up with the customer if the order is still unpaid.",
  unmatched_credit: "Import the gateway report covering this date, or match the credit manually from Settlements.",
};

function templateExplanation(c: ExceptionContext) {
  const parts = [`${c.title}. ${c.detail}`];
  if (c.recoverable > 0) parts.push(`Amount at risk: ${inr(c.recoverable)} (${c.leakage === "gateway" ? "recoverable from the gateway" : c.leakage === "customer" ? "owed back to customers" : "under chargeback"}).`);
  parts.push(`Next step: ${NEXT_STEPS[c.type] ?? "Review the source transactions."}`);
  return parts.join("\n\n");
}

const EXPLAIN_SYSTEM = `You are a payments reconciliation analyst for Indian businesses that collect through gateways (Razorpay, Cashfree, PayU, PhonePe, Paytm…) and settle into bank accounts.
You explain one reconciliation exception to a finance team member in plain English.

Rules:
- Use only the figures, dates and IDs given in the input. Never compute new totals, rates or percentages; if a figure is not given, describe it in words.
- Write rupee amounts as ₹ with Indian digit grouping, exactly as given.
- Be concrete and brief: 3 short paragraphs at most, then a short list of next steps.
- Say what most likely caused it, what is uncertain, and what to check in the gateway dashboard or bank statement.
- Never suggest sharing passwords or moving money. The business only reads statements.`;

const ExplainSchema = z.object({
  summary: z.string(),
  likely_causes: z.array(z.string()),
  next_steps: z.array(z.string()),
});

export async function explainException(c: ExceptionContext): Promise<{ text: string; engine: "ai" | "template"; warnings: number[] }> {
  if (aiEnabled()) {
    try {
      const res = await getClient().beta.messages.parse({
        model: MODEL,
        max_tokens: 4000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low", format: betaZodOutputFormat(ExplainSchema) },
        system: EXPLAIN_SYSTEM,
        messages: [{ role: "user", content: `Exception (computed by the reconciliation engine from imported statements):\n${JSON.stringify(c, null, 2)}` }],
      });
      if (res.stop_reason !== "refusal" && res.parsed_output) {
        const o = res.parsed_output;
        const text = [o.summary, o.likely_causes.length ? `Likely causes:\n${o.likely_causes.map((x) => `• ${x}`).join("\n")}` : "", `Next steps:\n${o.next_steps.map((x) => `• ${x}`).join("\n")}`].filter(Boolean).join("\n\n");
        const known = [c.amount, c.recoverable, ...c.transactions.flatMap((t) => [t.amount, t.fee, t.net])];
        return { text, engine: "ai", warnings: unverifiedFigures(text, known) };
      }
    } catch (err) {
      handleAiError(err, "explain");
    }
  }
  return { text: templateExplanation(c), engine: "template", warnings: [] };
}

// ---------------- Recovery case drafts ----------------

export type CaseEvidence = {
  caseNumber: string; business: string; gateway: string | null; merchantId: string | null; category: string; claimAmount: number;
  issues: { type: string; title: string; detail: string; recoverable: number }[];
  transactions: { date: string; reference: string | null; orderId: string | null; utr: string | null; settlementId: string | null; kind: string; status: string; method: string | null; amount: number; fee: number; net: number; expectedFee?: number | null }[];
  bankCredits: { date: string; amount: number; description: string | null; account: string }[];
};

const DraftSchema = z.object({
  subject: z.string(),
  body: z.string(),
  explanation: z.string(),
});

const DRAFT_SYSTEM = `You prepare recovery cases for an Indian business's finance team: support tickets / emails to a payment gateway about missing, short or overcharged settlements, or internal notes about money owed to customers.

Rules:
- Use only the figures, dates, IDs and UTRs given in the evidence. Never invent, round differently, or compute new totals. The claim amount is already computed — quote it exactly.
- subject: one line with the case number, gateway merchant ID if given, and the issue.
- body: a polite, firm ticket the business can paste into the gateway's support portal. Open with the merchant and the claim, list each issue with its transaction IDs / UTRs / dates and amounts, state the expected vs actual figures exactly as given, and ask for a specific action (pay the settlement, refund excess fees, share the settlement breakup) and a reply. Mention that a CSV of the transactions is attached. For customer-owed cases write an internal note listing refunds to process instead of a gateway ticket.
- explanation: 2–4 sentences for the finance manager on what happened and why this claim is justified.
- Plain text only, no markdown tables. Use ₹ with Indian digit grouping. Never ask for or include passwords or bank credentials.`;

function templateDraft(e: CaseEvidence) {
  const gw = e.gateway ?? "the payment gateway";
  if (e.category === "customer") {
    return {
      subject: `${e.caseNumber}: refunds owed to customers (${inr(e.claimAmount)})`,
      body: [`Internal note: ${e.business}`, "", `The following payments need a refund to the customer or confirmation that the charge was intended. Total ${inr(e.claimAmount)}.`, "",
        ...e.issues.map((i, n) => `${n + 1}. ${i.title}\n   ${i.detail}`), "", "Process each refund from the gateway dashboard and record the refund ID on this case."].join("\n"),
      explanation: `Customers were charged ${inr(e.claimAmount)} more than they should have been (duplicate or failed-but-settled payments). Refunding promptly avoids chargebacks.`,
    };
  }
  return {
    subject: `${e.caseNumber}: ${e.issues.every((i) => i.type === "fee_discrepancy") ? "MDR / GST overcharge" : "settlement discrepancy"} of ${inr(e.claimAmount)}${e.merchantId ? ` (MID ${e.merchantId})` : ""}`,
    body: [
      `Dear ${gw} support team,`, "",
      `We are writing on behalf of ${e.business}${e.merchantId ? ` (merchant ID ${e.merchantId})` : ""} about settlement discrepancies totalling ${inr(e.claimAmount)} found while reconciling our ${gw} reports with our bank statements.`, "",
      ...e.issues.map((i, n) => `${n + 1}. ${i.title}\n   ${i.detail}\n   Amount claimed: ${inr(i.recoverable)}`), "",
      `The transaction-level evidence (payment IDs, UTRs, expected and actual amounts) is attached as a CSV.`, "",
      `Please investigate and either credit the amount due, refund the excess charges, or share the settlement breakup explaining the difference. Kindly reply with a reference number and an expected resolution date.`, "",
      `Regards,`, `Finance team, ${e.business}`,
    ].join("\n"),
    explanation: `Our imported ${gw} reports show ${inr(e.claimAmount)} that should have reached the bank but did not (or was deducted above the contracted rate). The figures come straight from the matched source rows attached to this case.`,
  };
}

export async function draftCase(e: CaseEvidence): Promise<{ subject: string; body: string; explanation: string; engine: "ai" | "template"; warnings: number[] }> {
  if (aiEnabled()) {
    try {
      const res = await getClient().beta.messages.parse({
        model: MODEL,
        max_tokens: 8000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium", format: betaZodOutputFormat(DraftSchema) },
        system: DRAFT_SYSTEM,
        messages: [{ role: "user", content: `Evidence for the case (all figures computed from imported source records):\n${JSON.stringify({ ...e, transactions: e.transactions.slice(0, 150) }, null, 2)}` }],
      });
      if (res.stop_reason !== "refusal" && res.parsed_output) {
        const o = res.parsed_output;
        const known = [e.claimAmount, ...e.issues.map((i) => i.recoverable), ...e.transactions.flatMap((t) => [t.amount, t.fee, t.net, t.expectedFee ?? 0]), ...e.bankCredits.map((b) => b.amount)];
        // Figures inside issue details were computed by the engine, so they count as verified too.
        for (const i of e.issues) for (const m of i.detail.matchAll(/₹([\d,]+(?:\.\d{1,2})?)/g)) known.push(Number(m[1].replace(/,/g, "")));
        return { ...o, engine: "ai", warnings: unverifiedFigures(`${o.subject}\n${o.body}\n${o.explanation}`, known) };
      }
    } catch (err) {
      handleAiError(err, "draft");
    }
  }
  return { ...templateDraft(e), engine: "template", warnings: [] };
}
