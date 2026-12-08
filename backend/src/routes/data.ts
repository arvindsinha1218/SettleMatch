import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/db";
import { HttpError, orgOf } from "../lib/auth";
import { assertAccountLimit } from "../lib/plans";
import { dateRange } from "../lib/util";
import { FIELDS, kindMismatch, parseStatement, type Mapping } from "../services/importer";
import { importStatement, runReconciliation } from "../services/reconcile";
import { generateSamples } from "../services/samples";

// ---------------- Accounts ----------------
export const accounts = Router();

const AccountBody = z.object({
  kind: z.enum(["bank", "gateway"]),
  name: z.string().min(2),
  provider: z.string().min(2),
  identifier: z.string().optional().nullable(),
  settlesToId: z.string().optional().nullable(),
  mdrRate: z.number().min(0).max(10).optional().nullable(),
  mdrRates: z.record(z.string(), z.number().min(0).max(10)).optional(),
  gstOnFee: z.number().min(0).max(30).optional(),
  settlementDays: z.number().int().min(0).max(30).optional().nullable(),
  supportEmail: z.string().email().optional().nullable().or(z.literal("")),
});
const gatewayFields = (b: z.infer<typeof AccountBody> | Partial<z.infer<typeof AccountBody>>) => ({
  mdrRate: b.mdrRate, mdrRates: b.mdrRates ? JSON.stringify(b.mdrRates) : undefined, gstOnFee: b.gstOnFee, settlementDays: b.settlementDays, supportEmail: b.supportEmail || null,
});

accounts.get("/", async (req, res) => {
  const orgId = orgOf(req);
  const list = await prisma.account.findMany({ where: { orgId }, orderBy: [{ kind: "asc" }, { createdAt: "asc" }], include: { settlesTo: { select: { id: true, name: true } } } });
  const stats = await prisma.transaction.groupBy({ by: ["accountId"], where: { orgId }, _count: true, _max: { date: true }, _min: { date: true } });
  const matched = await prisma.transaction.groupBy({ by: ["accountId"], where: { orgId, matchId: { not: null } }, _count: true });
  res.json(list.map((a) => {
    const s = stats.find((x) => x.accountId === a.id);
    return { ...a, txnCount: s?._count ?? 0, firstDate: s?._min.date ?? null, lastDate: s?._max.date ?? null, matchedCount: matched.find((m) => m.accountId === a.id)?._count ?? 0 };
  }));
});

accounts.post("/", async (req, res) => {
  const orgId = orgOf(req);
  const b = AccountBody.parse(req.body);
  await assertAccountLimit(orgId, b.kind);
  if (b.settlesToId && !(await prisma.account.findFirst({ where: { id: b.settlesToId, orgId, kind: "bank" } }))) throw new HttpError(400, "Settlement account must be one of your bank accounts");
  const gw = b.kind === "gateway" ? gatewayFields(b) : {};
  const account = await prisma.account.create({ data: { orgId, kind: b.kind, name: b.name, provider: b.provider, identifier: b.identifier, settlesToId: b.kind === "gateway" ? b.settlesToId || null : null, ...gw } });
  res.status(201).json(account);
});

accounts.put("/:id", async (req, res) => {
  const orgId = orgOf(req);
  const b = AccountBody.partial().parse(req.body);
  const a = await prisma.account.findFirst({ where: { id: String(req.params.id), orgId } });
  if (!a) throw new HttpError(404, "Account not found");
  const updated = await prisma.account.update({
    where: { id: a.id },
    data: { name: b.name, provider: b.provider, identifier: b.identifier, settlesToId: a.kind === "gateway" ? (b.settlesToId === undefined ? a.settlesToId : b.settlesToId || null) : null, ...(a.kind === "gateway" ? gatewayFields(b) : {}) },
  });
  // Contract terms change fee / delay checks.
  if (a.kind === "gateway") await runReconciliation(orgId);
  res.json(updated);
});

accounts.delete("/:id", async (req, res) => {
  const orgId = orgOf(req);
  const a = await prisma.account.findFirst({ where: { id: String(req.params.id), orgId } });
  if (!a) throw new HttpError(404, "Account not found");
  await prisma.account.delete({ where: { id: a.id } });
  await runReconciliation(orgId);
  res.json({ ok: true });
});

// ---------------- Imports ----------------
export const imports = Router();

const MappingBody = z.partialRecord(z.enum(FIELDS), z.string()).optional();

imports.get("/", async (req, res) => {
  res.json(await prisma.import.findMany({ where: { orgId: orgOf(req) }, orderBy: { createdAt: "desc" }, include: { account: { select: { name: true, kind: true, provider: true } } } }));
});

/** Parses without saving: shows detected format, column mapping, first rows and errors. */
imports.post("/preview", async (req, res) => {
  const b = z.object({ accountId: z.string(), text: z.string().min(1).max(15_000_000), mapping: MappingBody }).parse(req.body);
  const account = await prisma.account.findFirst({ where: { id: b.accountId, orgId: orgOf(req) } });
  if (!account) throw new HttpError(404, "Account not found");
  const p = parseStatement(b.text, account.id, account.kind as "bank" | "gateway", b.mapping as Mapping);
  const credits = p.rows.filter((r) => r.direction === "credit");
  res.json({
    format: p.format, mismatch: kindMismatch(p.format, account.kind as "bank" | "gateway", account.name), headers: p.headers, mapping: p.mapping, totalRows: p.totalRows, parsedRows: p.rows.length, errors: p.errors.slice(0, 20),
    sample: p.rows.slice(0, 8).map(({ fingerprint: _f, ...r }) => r),
    summary: { credits: credits.length, creditAmount: credits.reduce((s, r) => s + r.amount, 0), debits: p.rows.length - credits.length, debitAmount: p.rows.filter((r) => r.direction === "debit").reduce((s, r) => s + r.amount, 0), from: p.rows.length ? new Date(Math.min(...p.rows.map((r) => r.date.getTime()))) : null, to: p.rows.length ? new Date(Math.max(...p.rows.map((r) => r.date.getTime()))) : null },
  });
});

imports.post("/", async (req, res) => {
  const orgId = orgOf(req);
  const b = z.object({ accountId: z.string(), fileName: z.string().min(1), text: z.string().min(1).max(15_000_000), mapping: MappingBody, reconcile: z.boolean().default(true) }).parse(req.body);
  const result = await importStatement(orgId, b.accountId, b.fileName, b.text, b.mapping as Mapping);
  const run = b.reconcile ? await runReconciliation(orgId) : null;
  res.status(201).json({ ...result, run });
});

imports.delete("/:id", async (req, res) => {
  const orgId = orgOf(req);
  const imp = await prisma.import.findFirst({ where: { id: String(req.params.id), orgId } });
  if (!imp) throw new HttpError(404, "Import not found");
  await prisma.import.delete({ where: { id: imp.id } });
  await runReconciliation(orgId);
  res.json({ ok: true });
});

/** Sample exports to try the importer with. */
imports.get("/samples", (_req, res) => {
  res.json(generateSamples().files.map((f) => ({ name: f.name, account: f.account, size: f.text.length })));
});
imports.get("/samples/:name", (req, res) => {
  const f = generateSamples().files.find((x) => x.name === req.params.name);
  if (!f) throw new HttpError(404, "Sample not found");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${f.name}"`);
  res.send(f.text);
});

// ---------------- Transactions ----------------
export const transactions = Router();

transactions.get("/", async (req, res) => {
  const orgId = orgOf(req);
  const q = req.query as Record<string, string>;
  const page = Math.max(1, Number(q.page) || 1);
  const size = Math.min(200, Number(q.size) || 50);
  const where: any = { orgId };
  if (q.accountId) where.accountId = q.accountId;
  if (q.source) where.source = q.source;
  if (q.kind) where.kind = q.kind;
  if (q.status) where.status = q.status;
  if (q.direction) where.direction = q.direction;
  if (q.matched === "yes") where.matchId = { not: null };
  if (q.matched === "no") where.matchId = null;
  const range = dateRange(q);
  if (range) where.date = range;
  if (q.q) {
    const s = q.q.trim();
    const n = Number(s.replace(/[₹,]/g, ""));
    where.OR = [{ reference: { contains: s } }, { utr: { contains: s.toUpperCase() } }, { orderId: { contains: s } }, { description: { contains: s } }, { customer: { contains: s } }, { settlementId: { contains: s } }, ...(isNaN(n) ? [] : [{ amount: n }])];
  }
  const [rows, total, sums] = await Promise.all([
    prisma.transaction.findMany({ where, orderBy: [{ date: "desc" }, { id: "asc" }], skip: (page - 1) * size, take: size, include: { account: { select: { name: true, provider: true } }, match: { select: { id: true, rule: true, confidence: true, status: true } } } }),
    prisma.transaction.count({ where }),
    prisma.transaction.groupBy({ by: ["direction"], where, _sum: { amount: true } }),
  ]);
  res.json({ rows, total, page, size, credit: sums.find((s) => s.direction === "credit")?._sum.amount ?? 0, debit: sums.find((s) => s.direction === "debit")?._sum.amount ?? 0 });
});

transactions.get("/:id", async (req, res) => {
  const t = await prisma.transaction.findFirst({
    where: { id: String(req.params.id), orgId: orgOf(req) },
    include: { account: true, import: { select: { fileName: true, createdAt: true } }, exceptions: true, match: { include: { transactions: { include: { account: { select: { name: true } } }, orderBy: { date: "asc" } } } } },
  });
  if (!t) throw new HttpError(404, "Transaction not found");
  res.json(t);
});
