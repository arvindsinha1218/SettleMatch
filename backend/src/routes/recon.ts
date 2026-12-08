import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/db";
import { HttpError, orgOf } from "../lib/auth";
import { addDays, dateRange, dayKey, round2, startOfDay } from "../lib/util";
import { PLANS, planOf } from "../lib/plans";
import { toCsv } from "../services/csv";
import { manualMatch, runReconciliation, unmatch } from "../services/reconcile";

// ---------------- Reconciliation: runs & matches ----------------
export const recon = Router();

recon.post("/run", async (req, res) => res.json(await runReconciliation(orgOf(req))));

recon.get("/runs", async (req, res) => res.json(await prisma.run.findMany({ where: { orgId: orgOf(req) }, orderBy: { createdAt: "desc" }, take: 20 })));

recon.get("/matches", async (req, res) => {
  const orgId = orgOf(req);
  const q = req.query as Record<string, string>;
  const where: any = { orgId };
  if (q.rule) where.rule = q.rule;
  if (q.status) where.status = q.status;
  if (q.issue === "yes") where.NOT = { difference: { gte: -1, lte: 1 } };
  const matches = await prisma.match.findMany({
    where, orderBy: { createdAt: "desc" }, take: 500,
    include: { transactions: { select: { id: true, source: true, date: true, amount: true, net: true, direction: true, utr: true, settlementId: true, description: true, account: { select: { name: true, provider: true } } } } },
  });
  const range = dateRange(q);
  const out = matches.map((m) => {
    const bank = m.transactions.find((t) => t.source === "bank");
    const gw = m.transactions.filter((t) => t.source === "gateway");
    return {
      id: m.id, rule: m.rule, confidence: m.confidence, status: m.status, expected: m.expected, received: m.received, difference: m.difference,
      bank: bank && { id: bank.id, date: bank.date, amount: bank.amount, description: bank.description, account: bank.account.name },
      gateway: gw[0]?.account.name ?? "—", provider: gw[0]?.account.provider, count: gw.length, utr: gw.find((t) => t.utr)?.utr ?? gw.find((t) => t.settlementId)?.settlementId ?? null,
      from: gw.length ? new Date(Math.min(...gw.map((t) => t.date.getTime()))) : null, to: gw.length ? new Date(Math.max(...gw.map((t) => t.date.getTime()))) : null,
    };
  }).filter((m) => !range || (m.bank && (!range.gte || m.bank.date >= range.gte) && (!range.lte || m.bank.date <= range.lte)));
  out.sort((a, b) => (b.bank?.date.getTime() ?? 0) - (a.bank?.date.getTime() ?? 0));
  res.json(out);
});

recon.get("/matches/:id", async (req, res) => {
  const m = await prisma.match.findFirst({ where: { id: String(req.params.id), orgId: orgOf(req) }, include: { transactions: { orderBy: [{ source: "asc" }, { date: "asc" }], include: { account: { select: { name: true, provider: true } } } } } });
  if (!m) throw new HttpError(404, "Match not found");
  res.json(m);
});

recon.post("/matches/:id/confirm", async (req, res) => {
  const orgId = orgOf(req);
  const m = await prisma.match.findFirst({ where: { id: String(req.params.id), orgId } });
  if (!m) throw new HttpError(404, "Match not found");
  res.json(await prisma.match.update({ where: { id: m.id }, data: { status: m.status === "manual" ? "manual" : "confirmed" } }));
});

recon.delete("/matches/:id", async (req, res) => {
  await unmatch(orgOf(req), [String(req.params.id)]);
  res.json({ ok: true });
});

recon.post("/matches", async (req, res) => {
  const b = z.object({ bankId: z.string(), gatewayIds: z.array(z.string()).min(1).max(5000) }).parse(req.body);
  const orgId = orgOf(req);
  const m = await manualMatch(orgId, b.bankId, b.gatewayIds);
  await runReconciliation(orgId); // refresh exceptions around the new match
  res.status(201).json(m);
});

/** Unmatched gateway rows that could explain a bank credit: same settlement account, settled before the credit. */
recon.get("/candidates/:bankId", async (req, res) => {
  const orgId = orgOf(req);
  const bank = await prisma.transaction.findFirst({ where: { id: String(req.params.bankId), orgId, source: "bank" } });
  if (!bank) throw new HttpError(404, "Bank transaction not found");
  const gateways = await prisma.account.findMany({ where: { orgId, kind: "gateway", OR: [{ settlesToId: bank.accountId }, { settlesToId: null }] }, select: { id: true } });
  const rows = await prisma.transaction.findMany({
    where: { orgId, source: "gateway", matchId: null, status: "success", accountId: { in: gateways.map((g) => g.id) }, date: { gte: addDays(startOfDay(bank.date), -10), lte: bank.date } },
    orderBy: { date: "asc" }, take: 1000, include: { account: { select: { name: true } } },
  });
  // Suggest the settlement batches (same UTR / day) whose net is closest to the credit.
  const groups = new Map<string, { key: string; label: string; ids: string[]; net: number }>();
  for (const t of rows) {
    const key = t.utr ?? t.settlementId ?? `${t.accountId}:${dayKey(t.date)}`;
    const g = groups.get(key) ?? { key, label: `${t.account.name} · ${t.utr ?? t.settlementId ?? dayKey(t.date)}`, ids: [], net: 0 };
    g.ids.push(t.id);
    g.net = round2(g.net + (t.direction === "credit" ? t.net : -t.net));
    groups.set(key, g);
  }
  const suggestions = [...groups.values()].sort((a, b) => Math.abs(a.net - bank.amount) - Math.abs(b.net - bank.amount)).slice(0, 8);
  res.json({ bank, rows, suggestions });
});

// ---------------- Exceptions ----------------
export const exceptions = Router();

exceptions.get("/", async (req, res) => {
  const orgId = orgOf(req);
  const q = req.query as Record<string, string>;
  const where: any = { orgId };
  if (q.type) where.type = q.type;
  if (q.status) where.status = q.status;
  if (q.severity) where.severity = q.severity;
  const [rows, counts] = await Promise.all([
    prisma.exception.findMany({ where, orderBy: [{ createdAt: "desc" }], take: 1000, include: { case: { select: { id: true, number: true, status: true } }, transaction: { select: { id: true, date: true, reference: true, orderId: true, utr: true, account: { select: { name: true } } } } } }),
    prisma.exception.groupBy({ by: ["type", "status"], where: { orgId }, _count: true, _sum: { amount: true } }),
  ]);
  const sev = { high: 0, medium: 1, low: 2 } as Record<string, number>;
  rows.sort((a, b) => sev[a.severity] - sev[b.severity] || (b.transaction?.date.getTime() ?? 0) - (a.transaction?.date.getTime() ?? 0));
  res.json({ rows, counts });
});

exceptions.patch("/:id", async (req, res) => {
  const orgId = orgOf(req);
  const b = z.object({ status: z.enum(["open", "resolved", "ignored"]), note: z.string().max(2000).optional().nullable() }).parse(req.body);
  const e = await prisma.exception.findFirst({ where: { id: String(req.params.id), orgId } });
  if (!e) throw new HttpError(404, "Exception not found");
  res.json(await prisma.exception.update({ where: { id: e.id }, data: { status: b.status, note: b.note ?? e.note, resolvedAt: b.status === "open" ? null : new Date() } }));
});

exceptions.post("/bulk", async (req, res) => {
  const b = z.object({ ids: z.array(z.string()).min(1), status: z.enum(["open", "resolved", "ignored"]), note: z.string().optional() }).parse(req.body);
  const r = await prisma.exception.updateMany({ where: { orgId: orgOf(req), id: { in: b.ids } }, data: { status: b.status, ...(b.note && { note: b.note }), resolvedAt: b.status === "open" ? null : new Date() } });
  res.json({ updated: r.count });
});

// ---------------- Dashboard ----------------
export const dashboard = Router();

dashboard.get("/", async (req, res) => {
  const orgId = orgOf(req);
  const [accounts, gw, bankCredits, openEx, lastRun, matches] = await Promise.all([
    prisma.account.findMany({ where: { orgId }, select: { id: true, name: true, kind: true, provider: true } }),
    prisma.transaction.findMany({ where: { orgId, source: "gateway" }, select: { date: true, amount: true, net: true, fee: true, kind: true, status: true, direction: true, matchId: true, accountId: true } }),
    prisma.transaction.findMany({ where: { orgId, source: "bank", direction: "credit" }, select: { date: true, amount: true, matchId: true, kind: true } }),
    prisma.exception.groupBy({ by: ["type", "severity"], where: { orgId, status: "open" }, _count: true, _sum: { amount: true } }),
    prisma.run.findFirst({ where: { orgId }, orderBy: { createdAt: "desc" } }),
    prisma.match.findMany({ where: { orgId }, select: { difference: true } }),
  ]);
  const [leak, caseRows] = await Promise.all([
    prisma.exception.groupBy({ by: ["leakage"], where: { orgId, status: "open", leakage: { not: "none" } }, _sum: { recoverable: true }, _count: true }),
    prisma.recoveryCase.findMany({ where: { orgId }, select: { status: true, claimAmount: true, recoveredAmount: true, followUpAt: true } }),
  ]);
  const openCases = caseRows.filter((c) => !["recovered", "written_off", "closed"].includes(c.status));
  const leakSum = (k?: string) => round2(leak.filter((l) => !k || l.leakage === k).reduce((s, l) => s + (l._sum.recoverable ?? 0), 0));
  const settleable = gw.filter((t) => t.status === "success" && t.kind !== "settlement");
  const matched = settleable.filter((t) => t.matchId);
  const sum = (a: { net: number; direction: string }[]) => round2(a.reduce((s, t) => s + (t.direction === "credit" ? t.net : -t.net), 0));

  // Daily: expected (gateway net by payment day) vs received (matched bank credits by credit day), last 30 days.
  const since = addDays(startOfDay(), -30);
  const daily = new Map<string, { day: string; collected: number; received: number; unsettled: number }>();
  for (let i = 0; i < 30; i++) { const k = dayKey(addDays(since, i)); daily.set(k, { day: k, collected: 0, received: 0, unsettled: 0 }); }
  for (const t of settleable) {
    const d = daily.get(dayKey(t.date));
    if (!d) continue;
    const v = t.direction === "credit" ? t.net : -t.net;
    d.collected = round2(d.collected + v);
    if (!t.matchId) d.unsettled = round2(d.unsettled + v);
  }
  for (const c of bankCredits) { const d = daily.get(dayKey(c.date)); if (d && c.matchId) d.received = round2(d.received + c.amount); }

  const byAccount = accounts.filter((a) => a.kind === "gateway").map((a) => {
    const rows = settleable.filter((t) => t.accountId === a.id);
    const m = rows.filter((t) => t.matchId);
    return { id: a.id, name: a.name, provider: a.provider, rows: rows.length, matched: m.length, collected: sum(rows), settled: sum(m), pending: round2(sum(rows) - sum(m)), fees: round2(rows.reduce((s, t) => s + t.fee, 0)), matchRate: rows.length ? Math.round((m.length / rows.length) * 1000) / 10 : 0 };
  });

  res.json({
    lastRun,
    kpis: {
      matchRate: settleable.length ? Math.round((matched.length / settleable.length) * 1000) / 10 : 0,
      gatewayRows: settleable.length, matchedRows: matched.length,
      collected: sum(settleable), settled: sum(matched), unsettled: round2(sum(settleable) - sum(matched)),
      fees: round2(settleable.reduce((s, t) => s + t.fee, 0)),
      refunds: round2(gw.filter((t) => t.kind === "refund" && t.status === "success").reduce((s, t) => s + t.amount, 0)),
      failed: gw.filter((t) => t.status === "failed").length,
      failedAmount: round2(gw.filter((t) => t.status === "failed").reduce((s, t) => s + t.amount, 0)),
      settlementGap: round2(matches.reduce((s, m) => s + Math.min(0, m.difference), 0)),
      unmatchedBankCredits: bankCredits.filter((c) => !c.matchId && c.kind === "settlement").length,
      openExceptions: openEx.reduce((s, e) => s + e._count, 0),
      highExceptions: openEx.filter((e) => e.severity === "high").reduce((s, e) => s + e._count, 0),
      delayed: openEx.filter((e) => e.type === "delayed_settlement").reduce((s, e) => s + e._count, 0),
    },
    leakage: {
      atRisk: leakSum(), gateway: leakSum("gateway"), customer: leakSum("customer"), chargeback: leakSum("chargeback"),
      underRecovery: round2(openCases.reduce((s, c) => s + c.claimAmount - c.recoveredAmount, 0)),
      recovered: round2(caseRows.reduce((s, c) => s + c.recoveredAmount, 0)),
      openCases: openCases.length, followUpsDue: openCases.filter((c) => c.followUpAt && c.followUpAt <= new Date()).length,
    },
    exceptionsByType: Object.values(openEx.reduce((acc, e) => {
      const x = (acc[e.type] ??= { type: e.type, count: 0, amount: 0, high: 0 });
      x.count += e._count; x.amount = round2(x.amount + (e._sum.amount ?? 0)); if (e.severity === "high") x.high += e._count;
      return acc;
    }, {} as Record<string, { type: string; count: number; amount: number; high: number }>)),
    daily: [...daily.values()],
    byAccount,
    accounts: accounts.length,
  });
});

// ---------------- Reports ----------------
export const reports = Router();

async function reportData(orgId: string, q: Record<string, string>) {
  const range = dateRange(q) ?? { gte: addDays(startOfDay(), -30), lte: new Date() };
  const [org, accounts, txns, ex] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true } }),
    prisma.account.findMany({ where: { orgId }, include: { settlesTo: { select: { name: true } } } }),
    prisma.transaction.findMany({ where: { orgId, date: range }, include: { match: { select: { rule: true, status: true } } } }),
    prisma.exception.findMany({ where: { orgId, transaction: { date: range } }, include: { transaction: { select: { date: true, reference: true, account: { select: { name: true } } } } }, orderBy: [{ severity: "asc" }, { amount: "desc" }] }),
  ]);
  const signed = (t: { net: number; direction: string }) => (t.direction === "credit" ? t.net : -t.net);
  const perAccount = accounts.map((a) => {
    const rows = txns.filter((t) => t.accountId === a.id);
    if (a.kind === "gateway") {
      const ok = rows.filter((t) => t.status === "success" && t.kind !== "settlement");
      const pays = ok.filter((t) => t.kind === "payment");
      const refunds = ok.filter((t) => t.kind === "refund" || t.kind === "chargeback");
      const m = ok.filter((t) => t.matchId);
      return {
        id: a.id, name: a.name, kind: a.kind, provider: a.provider, settlesTo: a.settlesTo?.name ?? null,
        payments: pays.length, gross: round2(pays.reduce((s, t) => s + t.amount, 0)), fees: round2(ok.reduce((s, t) => s + t.fee, 0)),
        refunds: refunds.length, refundAmount: round2(refunds.reduce((s, t) => s + t.amount, 0)),
        failed: rows.filter((t) => t.status === "failed").length,
        net: round2(ok.reduce((s, t) => s + signed(t), 0)), settled: round2(m.reduce((s, t) => s + signed(t), 0)),
        unsettled: round2(ok.filter((t) => !t.matchId).reduce((s, t) => s + signed(t), 0)),
        matchRate: ok.length ? Math.round((m.length / ok.length) * 1000) / 10 : 0,
      };
    }
    const cr = rows.filter((t) => t.direction === "credit");
    const settle = cr.filter((t) => t.kind === "settlement");
    return {
      id: a.id, name: a.name, kind: a.kind, provider: a.provider, settlesTo: null,
      credits: cr.length, creditAmount: round2(cr.reduce((s, t) => s + t.amount, 0)), debitAmount: round2(rows.filter((t) => t.direction === "debit").reduce((s, t) => s + t.amount, 0)),
      settlementCredits: settle.length, settlementAmount: round2(settle.reduce((s, t) => s + t.amount, 0)),
      matchedCredits: cr.filter((t) => t.matchId).length, unmatchedSettlementCredits: settle.filter((t) => !t.matchId).length,
    };
  });
  const byType = Object.values(ex.reduce((acc, e) => {
    const x = (acc[e.type] ??= { type: e.type, open: 0, resolved: 0, ignored: 0, amount: 0 });
    x[e.status as "open" | "resolved" | "ignored"]++; if (e.status === "open") x.amount = round2(x.amount + e.amount);
    return acc;
  }, {} as Record<string, { type: string; open: number; resolved: number; ignored: number; amount: number }>));
  return { org: org.name, from: range.gte ?? null, to: range.lte ?? null, generatedAt: new Date(), perAccount, byType, exceptions: ex };
}

reports.get("/summary", async (req, res) => res.json(await reportData(orgOf(req), req.query as Record<string, string>)));

reports.get("/exceptions.csv", async (req, res) => {
  const d = await reportData(orgOf(req), req.query as Record<string, string>);
  csv(res, `exceptions_${tag(d)}.csv`, toCsv(["Type", "Severity", "Status", "Amount", "Title", "Detail", "Account", "Transaction date", "Reference", "Note"],
    d.exceptions.map((e) => [e.type, e.severity, e.status, e.amount, e.title, e.detail, e.transaction?.account.name, e.transaction?.date, e.transaction?.reference, e.note])));
});

reports.get("/transactions.csv", async (req, res) => {
  const orgId = orgOf(req);
  const range = dateRange(req.query as Record<string, string>) ?? { gte: addDays(startOfDay(), -30), lte: new Date() };
  const rows = await prisma.transaction.findMany({ where: { orgId, date: range }, orderBy: { date: "asc" }, include: { account: { select: { name: true } }, match: { select: { id: true, rule: true, status: true } } } });
  csv(res, `reconciliation_${dayKey(range.gte!)}_${dayKey(range.lte!)}.csv`, toCsv(["Date", "Account", "Source", "Kind", "Status", "Direction", "Amount", "Fee", "Net", "Reference", "UTR", "Settlement ID", "Order ID", "Customer", "Description", "Reconciled", "Match rule", "Match ID"],
    rows.map((t) => [t.date, t.account.name, t.source, t.kind, t.status, t.direction, t.amount, t.fee, t.net, t.reference, t.utr, t.settlementId, t.orderId, t.customer, t.description, t.matchId ? "yes" : "no", t.match?.rule, t.match?.id])));
});

reports.get("/settlements.csv", async (req, res) => {
  const orgId = orgOf(req);
  const range = dateRange(req.query as Record<string, string>) ?? { gte: addDays(startOfDay(), -30), lte: new Date() };
  const matches = await prisma.match.findMany({ where: { orgId, transactions: { some: { source: "bank", date: range } } }, include: { transactions: { include: { account: { select: { name: true } } } } } });
  csv(res, `settlements_${dayKey(range.gte!)}_${dayKey(range.lte!)}.csv`, toCsv(["Bank date", "Bank account", "Gateway", "UTR / batch", "Transactions", "Expected", "Received", "Difference", "Rule", "Confidence", "Status"],
    matches.map((m) => {
      const bank = m.transactions.find((t) => t.source === "bank");
      const gw = m.transactions.filter((t) => t.source === "gateway");
      return [bank?.date, bank?.account.name, gw[0]?.account.name, gw.find((t) => t.utr)?.utr ?? gw.find((t) => t.settlementId)?.settlementId ?? "", gw.length, m.expected, m.received, m.difference, m.rule, m.confidence, m.status];
    }).sort((a, b) => String(a[0]).localeCompare(String(b[0])))));
});

const tag = (d: { from: Date | null; to: Date | null }) => `${d.from ? dayKey(d.from) : "all"}_${d.to ? dayKey(d.to) : "now"}`;
function csv(res: any, name: string, body: string) {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  res.send("﻿" + body); // BOM so Excel reads ₹ correctly
}

// ---------------- Settings & billing ----------------
export const settings = Router();

settings.get("/", async (req, res) => {
  res.json(await prisma.organization.findUniqueOrThrow({ where: { id: orgOf(req) }, select: { name: true, amountTolerance: true, settlementDays: true, dateWindowDays: true, duplicateWindowMin: true, feeTolerancePct: true } }));
});
settings.put("/", async (req, res) => {
  const b = z.object({
    name: z.string().min(2), amountTolerance: z.number().min(0).max(1000), settlementDays: z.number().int().min(0).max(30),
    dateWindowDays: z.number().int().min(0).max(30), duplicateWindowMin: z.number().int().min(1).max(1440), feeTolerancePct: z.number().min(0).max(100),
  }).parse(req.body);
  const orgId = orgOf(req);
  await prisma.organization.update({ where: { id: orgId }, data: b });
  res.json(await runReconciliation(orgId));
});

export const billing = Router();
billing.get("/plans", (_req, res) => res.json(PLANS));
billing.get("/", async (req, res) => {
  const orgId = orgOf(req);
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const [gateways, banks, txns] = await Promise.all([prisma.account.count({ where: { orgId, kind: "gateway" } }), prisma.account.count({ where: { orgId, kind: "bank" } }), prisma.transaction.count({ where: { orgId, createdAt: { gte: monthStart } } })]);
  res.json({ plan: planOf(org.plan), status: org.subscriptionStatus, currentPeriodEnd: org.currentPeriodEnd, isDemo: org.isDemo, usage: { gateways, banks, txnsThisMonth: txns } });
});
/** Mock checkout — swap for Razorpay Subscriptions in production (see README). */
billing.post("/subscribe", async (req, res) => {
  const b = z.object({ plan: z.enum(["starter", "growth", "professional", "enterprise"]), cycle: z.enum(["monthly", "yearly"]).default("monthly") }).parse(req.body);
  const orgId = orgOf(req);
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  if (org.isDemo) throw new HttpError(400, "Demo workspaces cannot subscribe. Create your own account first.");
  await prisma.organization.update({ where: { id: orgId }, data: { plan: b.plan, subscriptionStatus: "active", currentPeriodEnd: addDays(new Date(), b.cycle === "yearly" ? 365 : 30) } });
  res.json({ ok: true });
});
