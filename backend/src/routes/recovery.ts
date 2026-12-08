import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/db";
import { HttpError, orgOf } from "../lib/auth";
import { assertFeature } from "../lib/plans";
import { addDays, dateRange, dayKey, round2, startOfDay } from "../lib/util";
import { toCsv } from "../services/csv";
import { contractedRate } from "../services/engine";
import { draftCase, explainException, type CaseEvidence } from "../services/ai";

const CLOSED = ["recovered", "written_off", "closed"];

// ---------------- AI explanation for one exception ----------------
export const explain = Router();

explain.post("/:id/explain", async (req, res) => {
  const orgId = orgOf(req);
  await assertFeature(orgId, "ai");
  const e = await prisma.exception.findFirst({ where: { id: String(req.params.id), orgId }, include: { transaction: { include: { account: true } } } });
  if (!e) throw new HttpError(404, "Exception not found");
  const ids = [...new Set([e.transactionId, ...e.relatedIds.split(",")].filter(Boolean))] as string[];
  const txns = await prisma.transaction.findMany({ where: { orgId, id: { in: ids.slice(0, 60) } }, include: { account: { select: { name: true } } }, orderBy: { date: "asc" } });
  const out = await explainException({
    type: e.type, title: e.title, detail: e.detail ?? "", amount: e.amount, recoverable: e.recoverable, leakage: e.leakage, severity: e.severity,
    account: e.transaction?.account.name ?? null,
    transactions: txns.map((t) => ({ date: dayKey(t.date), account: t.account.name, kind: t.kind, status: t.status, reference: t.reference, orderId: t.orderId, utr: t.utr, amount: t.amount, fee: t.fee, net: t.net, method: t.method, description: t.description })),
  });
  const warning = out.warnings.length ? `\n\n⚠ Not found in source records: ${out.warnings.map((w) => `₹${w.toLocaleString("en-IN")}`).join(", ")}. Verify before relying on these figures.` : "";
  const saved = await prisma.exception.update({ where: { id: e.id }, data: { aiExplanation: out.text + warning, aiAt: new Date() } });
  res.json({ explanation: saved.aiExplanation, engine: out.engine, warnings: out.warnings });
});

const NOUNS: Record<string, string> = { fee_discrepancy: "fee overcharges", missing_settlement: "missing settlements", amount_mismatch: "short settlements", duplicate_payment: "duplicate charges", failed_but_settled: "failed-but-debited payments", delayed_settlement: "delayed settlements" };
const caseNoun = (xs: { type: string; leakage: string }[]) => {
  const types = new Set(xs.map((x) => x.type));
  if (types.size === 1) return NOUNS[[...types][0]] ?? "settlement issues";
  return xs[0].leakage === "customer" ? "customer refunds" : "settlement issues";
};

// ---------------- Recovery cases ----------------
export const cases = Router();

cases.use(async (req, _res, next) => { await assertFeature(orgOf(req), "recovery"); next(); });

cases.get("/", async (req, res) => {
  const orgId = orgOf(req);
  const q = req.query as Record<string, string>;
  const where: any = { orgId };
  if (q.status === "open") where.status = { notIn: CLOSED };
  else if (q.status) where.status = q.status;
  if (q.category) where.category = q.category;
  const rows = await prisma.recoveryCase.findMany({ where, orderBy: { createdAt: "desc" }, include: { account: { select: { name: true, provider: true } }, _count: { select: { exceptions: true } } } });
  const all = await prisma.recoveryCase.findMany({ where: { orgId }, select: { status: true, claimAmount: true, recoveredAmount: true, followUpAt: true } });
  const open = all.filter((c) => !CLOSED.includes(c.status));
  res.json({
    rows,
    totals: {
      open: open.length, claimedOpen: round2(open.reduce((s, c) => s + c.claimAmount - c.recoveredAmount, 0)),
      recovered: round2(all.reduce((s, c) => s + c.recoveredAmount, 0)),
      writtenOff: round2(all.filter((c) => c.status === "written_off").reduce((s, c) => s + c.claimAmount - c.recoveredAmount, 0)),
      followUpsDue: open.filter((c) => c.followUpAt && c.followUpAt <= new Date()).length,
    },
  });
});

/** Creates a case from exceptions. The claim is the sum of their engine-computed recoverable amounts. */
cases.post("/", async (req, res) => {
  const orgId = orgOf(req);
  const b = z.object({ exceptionIds: z.array(z.string()).min(1).max(200), title: z.string().optional() }).parse(req.body);
  const ex = await prisma.exception.findMany({ where: { orgId, id: { in: b.exceptionIds } }, include: { transaction: { select: { accountId: true, source: true } } } });
  if (ex.length !== b.exceptionIds.length) throw new HttpError(404, "Some exceptions were not found");
  const taken = ex.find((e) => e.caseId);
  if (taken) throw new HttpError(409, `"${taken.title}" is already part of another case`);
  const recoverable = ex.filter((e) => e.leakage !== "none" && e.recoverable > 0);
  if (!recoverable.length) throw new HttpError(400, "None of these exceptions has money to recover");
  const categories = [...new Set(recoverable.map((e) => e.leakage))];
  if (categories.length > 1) throw new HttpError(400, "Keep gateway claims, customer refunds and chargebacks in separate cases");

  // The gateway the money is owed by: the gateway account of the related transactions.
  const relIds = recoverable.flatMap((e) => [e.transactionId, ...e.relatedIds.split(",")]).filter(Boolean) as string[];
  const rel = await prisma.transaction.findMany({ where: { orgId, id: { in: relIds.slice(0, 2000) }, source: "gateway" }, select: { accountId: true } });
  const accountIds = [...new Set(rel.map((r) => r.accountId))];
  const accountId = accountIds.length === 1 ? accountIds[0] : null;
  const account = accountId ? await prisma.account.findUnique({ where: { id: accountId } }) : null;
  const claim = round2(recoverable.reduce((s, e) => s + e.recoverable, 0));

  const org = await prisma.organization.update({ where: { id: orgId }, data: { nextCaseNo: { increment: 1 } } });
  const number = `CASE-${String(org.nextCaseNo - 1).padStart(4, "0")}`;
  const title = b.title || (recoverable.length === 1 ? recoverable[0].title : `${recoverable.length} ${caseNoun(recoverable)}${account ? ` · ${account.name}` : ""}`);
  const c = await prisma.recoveryCase.create({
    data: {
      orgId, number, accountId, title, category: categories[0], claimAmount: claim, followUpAt: addDays(startOfDay(), 3),
      events: { create: { type: "created", text: `Case opened from ${recoverable.length} exception(s). Claim ${claim.toLocaleString("en-IN", { style: "currency", currency: "INR" })} computed from source records.`, author: req.user!.name } },
    },
  });
  await prisma.exception.updateMany({ where: { orgId, id: { in: recoverable.map((e) => e.id) } }, data: { caseId: c.id } });
  res.status(201).json(c);
});

cases.get("/:id", async (req, res) => {
  const c = await prisma.recoveryCase.findFirst({
    where: { id: String(req.params.id), orgId: orgOf(req) },
    include: { account: true, exceptions: { orderBy: { amount: "desc" } }, events: { orderBy: { createdAt: "desc" } } },
  });
  if (!c) throw new HttpError(404, "Case not found");
  res.json(c);
});

const STATUS = ["draft", "raised", "in_progress", "recovered", "partially_recovered", "written_off", "closed"] as const;
const STATUS_LABEL: Record<string, string> = { draft: "Draft", raised: "Raised with gateway", in_progress: "In progress", recovered: "Recovered", partially_recovered: "Partially recovered", written_off: "Written off", closed: "Closed" };

cases.patch("/:id", async (req, res) => {
  const orgId = orgOf(req);
  const b = z.object({
    status: z.enum(STATUS).optional(), ticketRef: z.string().max(100).nullable().optional(), followUpAt: z.string().nullable().optional(),
    subject: z.string().max(500).nullable().optional(), body: z.string().max(20_000).nullable().optional(), title: z.string().min(2).max(200).optional(),
  }).parse(req.body);
  const c = await prisma.recoveryCase.findFirst({ where: { id: String(req.params.id), orgId } });
  if (!c) throw new HttpError(404, "Case not found");
  const data: any = { ...b, followUpAt: b.followUpAt === undefined ? undefined : b.followUpAt ? new Date(b.followUpAt) : null };
  const events: { type: string; text: string }[] = [];
  if (b.status && b.status !== c.status) {
    events.push({ type: b.status === "raised" ? "raised" : "status", text: `Status: ${STATUS_LABEL[c.status]} → ${STATUS_LABEL[b.status]}` });
    if (b.status === "raised" && !c.raisedAt) { data.raisedAt = new Date(); data.followUpAt ??= addDays(startOfDay(), 7); }
    if (CLOSED.includes(b.status)) { data.closedAt = new Date(); data.followUpAt = null; }
    else data.closedAt = null;
  }
  if (b.ticketRef && b.ticketRef !== c.ticketRef) events.push({ type: "note", text: `Gateway ticket reference: ${b.ticketRef}` });
  const updated = await prisma.recoveryCase.update({ where: { id: c.id }, data: { ...data, events: { create: events.map((e) => ({ ...e, author: req.user!.name })) } } });
  if (b.status && CLOSED.includes(b.status)) {
    await prisma.exception.updateMany({ where: { orgId, caseId: c.id, status: "open" }, data: { status: "resolved", resolvedAt: new Date(), note: `${STATUS_LABEL[b.status]} via ${c.number}` } });
  }
  res.json(updated);
});

/** Timeline entries. A "recovered" entry adds to the recovered amount and moves the status. */
cases.post("/:id/events", async (req, res) => {
  const orgId = orgOf(req);
  const b = z.object({ type: z.enum(["note", "follow_up", "recovered"]), text: z.string().max(5000).default(""), amount: z.number().positive().optional(), followUpAt: z.string().optional() }).parse(req.body);
  const c = await prisma.recoveryCase.findFirst({ where: { id: String(req.params.id), orgId } });
  if (!c) throw new HttpError(404, "Case not found");
  const data: any = {};
  let text = b.text;
  if (b.type === "recovered") {
    if (!b.amount) throw new HttpError(400, "Enter the amount received");
    const recovered = round2(c.recoveredAmount + b.amount);
    if (recovered > c.claimAmount + 1) throw new HttpError(400, `That would exceed the claim of ₹${c.claimAmount.toLocaleString("en-IN")}`);
    data.recoveredAmount = recovered;
    data.status = recovered >= c.claimAmount - 1 ? "recovered" : "partially_recovered";
    if (data.status === "recovered") { data.closedAt = new Date(); data.followUpAt = null; }
    text = `Received ₹${b.amount.toLocaleString("en-IN")}${b.text ? ` — ${b.text}` : ""}`;
  }
  if (b.type === "follow_up") { data.followUpAt = b.followUpAt ? new Date(b.followUpAt) : addDays(startOfDay(), 7); text = text || "Followed up with the gateway"; }
  const updated = await prisma.recoveryCase.update({ where: { id: c.id }, data: { ...data, events: { create: { type: b.type, text, amount: b.amount, author: req.user!.name } } } });
  if (data.status === "recovered") await prisma.exception.updateMany({ where: { orgId, caseId: c.id, status: "open" }, data: { status: "resolved", resolvedAt: new Date(), note: `Recovered via ${c.number}` } });
  res.status(201).json(updated);
});

async function evidenceFor(orgId: string, caseId: string): Promise<{ c: any; ev: CaseEvidence; rows: any[] }> {
  const c = await prisma.recoveryCase.findFirst({ where: { id: caseId, orgId }, include: { account: true, exceptions: true, org: { select: { name: true } } } });
  if (!c) throw new HttpError(404, "Case not found");
  const ids = [...new Set(c.exceptions.flatMap((e) => [e.transactionId, ...e.relatedIds.split(",")]).filter(Boolean))] as string[];
  const txns = await prisma.transaction.findMany({ where: { orgId, id: { in: ids } }, include: { account: true }, orderBy: [{ source: "asc" }, { date: "asc" }] });
  const feeCase = c.exceptions.some((e) => e.type === "fee_discrepancy");
  const gw = txns.filter((t) => t.source === "gateway");
  const ev: CaseEvidence = {
    caseNumber: c.number, business: c.org.name, gateway: c.account?.name ?? null, merchantId: c.account?.identifier ?? null, category: c.category, claimAmount: c.claimAmount,
    issues: c.exceptions.map((e) => ({ type: e.type, title: e.title, detail: e.detail ?? "", recoverable: e.recoverable })),
    transactions: gw.map((t) => {
      const rate = feeCase ? contractedRate(t.account, t.method) : null;
      return {
        date: dayKey(t.date), reference: t.reference, orderId: t.orderId, utr: t.utr, settlementId: t.settlementId, kind: t.kind, status: t.status, method: t.method, amount: t.amount, fee: t.fee, net: t.net,
        expectedFee: rate === null ? null : round2(t.amount * (rate / 100) * (1 + t.account.gstOnFee / 100)),
      };
    }),
    bankCredits: txns.filter((t) => t.source === "bank").map((t) => ({ date: dayKey(t.date), amount: t.amount, description: t.description, account: t.account.name })),
  };
  return { c, ev, rows: txns };
}

cases.post("/:id/draft", async (req, res) => {
  const orgId = orgOf(req);
  const { c, ev } = await evidenceFor(orgId, String(req.params.id));
  const d = await draftCase(ev);
  const warnings = d.warnings.length ? `Figures not found in source records: ${d.warnings.map((w) => `₹${w.toLocaleString("en-IN")}`).join(", ")}` : null;
  const updated = await prisma.recoveryCase.update({
    where: { id: c.id },
    data: {
      subject: d.subject, body: d.body, explanation: d.explanation, draftEngine: d.engine, draftWarnings: warnings,
      events: { create: { type: "drafted", text: `${d.engine === "ai" ? "AI Recovery Assistant" : "Template"} drafted the ticket${warnings ? ` — ${warnings}` : ""}`, author: req.user!.name } },
    },
  });
  res.json(updated);
});

cases.get("/:id/evidence", async (req, res) => {
  const { c, ev } = await evidenceFor(orgOf(req), String(req.params.id));
  res.json({ ...ev, status: c.status, ticketRef: c.ticketRef, createdAt: c.createdAt, raisedAt: c.raisedAt, subject: c.subject, explanation: c.explanation, recoveredAmount: c.recoveredAmount, supportEmail: c.account?.supportEmail ?? null });
});

cases.get("/:id/evidence.csv", async (req, res) => {
  const { c, ev } = await evidenceFor(orgOf(req), String(req.params.id));
  const body = toCsv(["Case", "Date", "Payment / refund ID", "Order ID", "Type", "Status", "Method", "Amount", "Fee + GST charged", "Expected fee + GST", "Net", "Settlement ID", "UTR"],
    ev.transactions.map((t) => [c.number, t.date, t.reference, t.orderId, t.kind, t.status, t.method, t.amount, t.fee, t.expectedFee ?? "", t.net, t.settlementId, t.utr]))
    + "\r\n" + toCsv(["Bank credit date", "Bank account", "Amount", "Narration"], ev.bankCredits.map((b) => [b.date, b.account, b.amount, b.description]));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${c.number}_evidence.csv"`);
  res.send("﻿" + body);
});

// ---------------- Monthly leakage report ----------------
export const leakage = Router();

leakage.get("/", async (req, res) => {
  const orgId = orgOf(req);
  const q = req.query as Record<string, string>;
  const range = dateRange(q) ?? { gte: new Date(new Date().getFullYear(), new Date().getMonth() - 5, 1), lte: new Date() };
  const [ex, caseRows, accounts] = await Promise.all([
    prisma.exception.findMany({ where: { orgId, leakage: { not: "none" }, transaction: { date: range } }, include: { transaction: { select: { date: true, accountId: true } }, case: { select: { status: true, number: true } } } }),
    prisma.recoveryCase.findMany({ where: { orgId }, include: { exceptions: { select: { recoverable: true, transaction: { select: { date: true } } } } } }),
    prisma.account.findMany({ where: { orgId }, select: { id: true, name: true, kind: true, settlesToId: true } }),
  ]);
  // Exceptions on a bank row (e.g. a short credit) belong to the gateway that settles into it — use the related gateway when known.
  const accName = new Map(accounts.map((a) => [a.id, a.name]));
  const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const months = new Map<string, any>();
  const blank = (m: string) => ({ month: m, detected: 0, gateway: 0, customer: 0, chargeback: 0, underRecovery: 0, recovered: 0, writtenOff: 0, unclaimed: 0, items: 0, byType: {} as Record<string, number> });
  const byGateway = new Map<string, { name: string; detected: number; items: number }>();
  for (const e of ex) {
    const d = e.transaction?.date;
    if (!d) continue;
    const m = months.get(monthKey(d)) ?? blank(monthKey(d));
    m.detected = round2(m.detected + e.recoverable);
    m[e.leakage] = round2(m[e.leakage] + e.recoverable);
    m.byType[e.type] = round2((m.byType[e.type] ?? 0) + e.recoverable);
    m.items++;
    if (!e.caseId && e.status === "open") m.unclaimed = round2(m.unclaimed + e.recoverable);
    months.set(m.month, m);
    const g = byGateway.get(e.transaction!.accountId) ?? { name: accName.get(e.transaction!.accountId) ?? "—", detected: 0, items: 0 };
    g.detected = round2(g.detected + e.recoverable); g.items++;
    byGateway.set(e.transaction!.accountId, g);
  }
  // Recovery outcomes, attributed to the month the money leaked (earliest exception on the case).
  for (const c of caseRows) {
    const dates = c.exceptions.map((e) => e.transaction?.date).filter(Boolean) as Date[];
    if (!dates.length) continue;
    const first = new Date(Math.min(...dates.map((d) => d.getTime())));
    if ((range.gte && first < range.gte) || (range.lte && first > range.lte)) continue;
    const m = months.get(monthKey(first)) ?? blank(monthKey(first));
    m.recovered = round2(m.recovered + c.recoveredAmount);
    if (c.status === "written_off") m.writtenOff = round2(m.writtenOff + c.claimAmount - c.recoveredAmount);
    else if (!CLOSED.includes(c.status)) m.underRecovery = round2(m.underRecovery + c.claimAmount - c.recoveredAmount);
    months.set(m.month, m);
  }
  const list = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
  const sum = (k: string) => round2(list.reduce((s, m) => s + m[k], 0));
  const top = ex.filter((e) => e.status === "open" && !e.caseId).sort((a, b) => b.recoverable - a.recoverable).slice(0, 10)
    .map((e) => ({ id: e.id, type: e.type, title: e.title, recoverable: e.recoverable, leakage: e.leakage, date: e.transaction?.date }));
  res.json({
    from: range.gte ?? null, to: range.lte ?? null,
    totals: { detected: sum("detected"), gateway: sum("gateway"), customer: sum("customer"), chargeback: sum("chargeback"), underRecovery: sum("underRecovery"), recovered: sum("recovered"), writtenOff: sum("writtenOff"), unclaimed: sum("unclaimed"), items: sum("items") },
    months: list, byGateway: [...byGateway.values()].sort((a, b) => b.detected - a.detected), topUnclaimed: top,
  });
});
