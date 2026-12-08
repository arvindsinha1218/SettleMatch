import { prisma } from "../lib/db";
import { HttpError } from "../lib/auth";
import { round2 } from "../lib/util";
import { parseStatement, type Mapping, kindMismatch } from "./importer";
import { assertImportAllowed } from "../lib/plans";
import { reconcile, type EngineTxn } from "./engine";

/** Re-runs matching for the whole organisation. Manual / confirmed matches and exception notes survive re-runs. */
export async function runReconciliation(orgId: string) {
  const started = Date.now();
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });

  // Drop previous automatic matches; keep the ones a person made or confirmed.
  const auto = await prisma.match.findMany({ where: { orgId, status: "auto" }, select: { id: true } });
  if (auto.length) {
    await prisma.transaction.updateMany({ where: { orgId, matchId: { in: auto.map((m) => m.id) } }, data: { matchId: null } });
    await prisma.match.deleteMany({ where: { id: { in: auto.map((m) => m.id) } } });
  }

  const [accounts, rows] = await Promise.all([
    prisma.account.findMany({ where: { orgId } }),
    prisma.transaction.findMany({ where: { orgId } }),
  ]);
  const txns: EngineTxn[] = rows.map((t) => ({ ...t, source: t.source as EngineTxn["source"], direction: t.direction as EngineTxn["direction"], locked: !!t.matchId }));
  const result = reconcile(txns, accounts, org);

  const run = await prisma.run.create({ data: { orgId, matched: result.matches.length, exceptions: 0, matchRate: result.stats.matchRate, durationMs: 0 } });

  for (const m of result.matches) {
    const match = await prisma.match.create({ data: { orgId, runId: run.id, rule: m.rule, confidence: m.confidence, expected: m.expected, received: m.received, difference: m.difference } });
    await prisma.transaction.updateMany({ where: { orgId, id: { in: [...m.gatewayIds, m.bankId] } }, data: { matchId: match.id } });
  }

  // Exceptions: upsert by stable key so resolved/ignored status and notes stick; open ones that no longer apply are removed.
  const keys = new Set(result.exceptions.map((e) => e.key));
  // Exceptions already attached to a recovery case are evidence — never delete them.
  await prisma.exception.deleteMany({ where: { orgId, status: "open", caseId: null, key: { notIn: [...keys] } } });
  for (const e of result.exceptions) {
    const data = {
      type: e.type, severity: e.severity, amount: e.amount, title: e.title, detail: e.detail, transactionId: e.transactionId, relatedIds: e.relatedIds.join(","), runId: run.id,
      recoverable: e.recoverable, leakage: e.leakage,
    };
    await prisma.exception.upsert({ where: { orgId_key: { orgId, key: e.key } }, create: { orgId, key: e.key, ...data }, update: data });
  }

  const open = await prisma.exception.count({ where: { orgId, status: "open" } });
  await prisma.run.update({ where: { id: run.id }, data: { exceptions: open, durationMs: Date.now() - started } });
  return { runId: run.id, ...result.stats, matches: result.matches.length, exceptions: result.exceptions.length, openExceptions: open, durationMs: Date.now() - started };
}

/** Imports a CSV into an account. Re-imported rows are skipped by fingerprint. */
export async function importStatement(orgId: string, accountId: string, fileName: string, text: string, mapping?: Mapping) {
  const account = await prisma.account.findFirst({ where: { id: accountId, orgId } });
  if (!account) throw new HttpError(404, "Account not found");
  const parsed = parseStatement(text, account.id, account.kind as "bank" | "gateway", mapping);
  const mismatch = kindMismatch(parsed.format, account.kind as "bank" | "gateway", account.name);
  if (mismatch) throw new HttpError(400, mismatch);
  if (!parsed.rows.length) throw new HttpError(400, parsed.errors[0]?.message ?? "No transactions found in the file");

  const existing = new Set((await prisma.transaction.findMany({ where: { orgId, fingerprint: { in: parsed.rows.map((r) => r.fingerprint) } }, select: { fingerprint: true } })).map((t) => t.fingerprint));
  const fresh = parsed.rows.filter((r) => !existing.has(r.fingerprint));
  await assertImportAllowed(orgId, fresh.length);

  const dates = parsed.rows.map((r) => r.date.getTime());
  const imp = await prisma.import.create({
    data: {
      orgId, accountId, fileName, format: parsed.format, rowCount: parsed.totalRows, inserted: fresh.length, skipped: parsed.rows.length - fresh.length,
      periodFrom: new Date(Math.min(...dates)), periodTo: new Date(Math.max(...dates)),
    },
  });
  const CHUNK = 500;
  for (let i = 0; i < fresh.length; i += CHUNK) {
    await prisma.transaction.createMany({
      data: fresh.slice(i, i + CHUNK).map((r) => ({ ...r, orgId, accountId, importId: imp.id, source: account.kind })),
    });
  }
  return { import: imp, errors: parsed.errors.slice(0, 50), mapping: parsed.mapping };
}

/** Manually matches gateway rows to one bank credit. Removes those rows from any automatic match first. */
export async function manualMatch(orgId: string, bankId: string, gatewayIds: string[]) {
  const rows = await prisma.transaction.findMany({ where: { orgId, id: { in: [bankId, ...gatewayIds] } } });
  const bank = rows.find((r) => r.id === bankId);
  const gw = rows.filter((r) => r.id !== bankId);
  if (!bank || bank.source !== "bank" || bank.direction !== "credit") throw new HttpError(400, "Pick a bank credit to match against");
  if (gw.length !== gatewayIds.length || gw.some((g) => g.source !== "gateway")) throw new HttpError(400, "Only gateway transactions can be matched to a bank credit");
  const affected = [...new Set(rows.map((r) => r.matchId).filter(Boolean))] as string[];
  if (affected.length) await unmatch(orgId, affected);
  const expected = round2(gw.reduce((s, g) => s + (g.direction === "credit" ? g.net : -g.net), 0));
  const match = await prisma.match.create({ data: { orgId, rule: "manual", confidence: 100, status: "manual", expected, received: bank.amount, difference: round2(bank.amount - expected) } });
  await prisma.transaction.updateMany({ where: { orgId, id: { in: [bankId, ...gatewayIds] } }, data: { matchId: match.id } });
  return match;
}

export async function unmatch(orgId: string, matchIds: string[]) {
  await prisma.transaction.updateMany({ where: { orgId, matchId: { in: matchIds } }, data: { matchId: null } });
  await prisma.match.deleteMany({ where: { orgId, id: { in: matchIds } } });
}
