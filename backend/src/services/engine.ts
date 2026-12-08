/**
 * Pure reconciliation engine — no database access, so it is unit-testable.
 *
 * 1. Gateway rows that share a settlement UTR / settlement id form a settlement batch.
 *    The batch is matched to the bank credit carrying that UTR (rule "utr"), or — failing that —
 *    to a bank credit of the same net amount a few days later (rule "amount_date").
 * 2. Gateway rows with no settlement reference are batched per gateway per day and matched by amount + date.
 * 3. Everything left over becomes an exception: missing settlements, short/excess settlements,
 *    duplicate payments, refunds, failed transactions, unexplained gateway credits in the bank.
 * 4. Leakage checks: fees above the contracted MDR + GST, and settlements that arrived late.
 *    Each exception carries `recoverable` (money at risk) and `leakage` (who owes it).
 */

export type EngineTxn = {
  id: string; accountId: string; source: "bank" | "gateway"; date: Date; direction: "credit" | "debit";
  amount: number; fee: number; net: number; kind: string; status: string;
  reference: string | null; utr: string | null; settlementId: string | null; orderId: string | null; customer: string | null; description: string | null;
  method?: string | null;
  locked: boolean; // part of a manual / confirmed match — the engine leaves it alone
};
export type EngineAccount = {
  id: string; kind: string; name: string; settlesToId: string | null;
  mdrRate?: number | null; mdrRates?: Record<string, number> | string | null; gstOnFee?: number | null;
  settlementDays?: number | null;
};
export type EngineSettings = { amountTolerance: number; settlementDays: number; dateWindowDays: number; duplicateWindowMin: number; feeTolerancePct?: number; today?: Date };
export type Leakage = "gateway" | "customer" | "chargeback" | "none";

export type EngineMatch = { rule: "utr" | "settlement_id" | "amount_date"; confidence: number; gatewayIds: string[]; bankId: string; expected: number; received: number; difference: number };
export type EngineException = {
  type: "missing_settlement" | "duplicate_payment" | "refund" | "failed_transaction" | "amount_mismatch" | "unmatched_credit" | "failed_but_settled" | "fee_discrepancy" | "delayed_settlement";
  severity: "high" | "medium" | "low"; amount: number; title: string; detail: string; transactionId: string | null; relatedIds: string[]; key: string;
  recoverable: number; leakage: Leakage;
};
export type EngineResult = {
  matches: EngineMatch[]; exceptions: EngineException[];
  stats: { gatewayRows: number; matchedRows: number; matchRate: number; settledAmount: number; pendingAmount: number; leakage: number };
};

const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
/** Signed effect of a gateway row on the payout: payments add their net, refunds/fees/chargebacks subtract. */
export const signedNet = (t: EngineTxn) => (t.direction === "credit" ? t.net : -t.net);
const SETTLEABLE = new Set(["payment", "refund", "chargeback", "adjustment", "fee"]);
const GATEWAY_WORDS = /RAZORPAY|CASHFREE|PAYU|STRIPE|PAYTM|PHONEPE|BILLDESK|CCAVENUE|JUSPAY|EASEBUZZ|INSTAMOJO|PINELABS|SETTLEMENT/i;

type Batch = { key: string; ref: string | null; refType: "utr" | "settlement_id" | "day"; accountId: string; rows: EngineTxn[]; net: number; lastDate: Date };

export function reconcile(txns: EngineTxn[], accounts: EngineAccount[], s: EngineSettings): EngineResult {
  const today = s.today ?? new Date();
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const matches: EngineMatch[] = [];
  const exceptions: EngineException[] = [];
  type Draft = Omit<EngineException, "recoverable" | "leakage"> & Partial<Pick<EngineException, "recoverable" | "leakage">>;
  const flag = (e: Draft) => exceptions.push({ recoverable: 0, leakage: "none", ...e });

  const gateway = txns.filter((t) => t.source === "gateway");
  const settleable = gateway.filter((t) => t.status === "success" && SETTLEABLE.has(t.kind));
  const bankCredits = txns.filter((t) => t.source === "bank" && t.direction === "credit" && !t.locked);
  const usedBank = new Set<string>();

  // Last statement date per bank account — a settlement can only be "missing" if the statement covers its expected date.
  const coverage = new Map<string, Date>();
  for (const t of txns) if (t.source === "bank" && (!coverage.get(t.accountId) || coverage.get(t.accountId)! < t.date)) coverage.set(t.accountId, t.date);
  const bankCoverage = (gatewayAccountId: string) => {
    const target = acc.get(gatewayAccountId)?.settlesToId;
    if (target) return coverage.get(target) ?? null;
    let max: Date | null = null;
    for (const d of coverage.values()) if (!max || d > max) max = d;
    return max;
  };
  const cycle = (gatewayAccountId: string) => acc.get(gatewayAccountId)?.settlementDays ?? s.settlementDays;
  const bankAllowed = (gatewayAccountId: string, bank: EngineTxn) => {
    const target = acc.get(gatewayAccountId)?.settlesToId;
    return !target || bank.accountId === target;
  };

  // ---- 1. Build settlement batches ----
  const batches = new Map<string, Batch>();
  const add = (key: string, ref: string | null, refType: Batch["refType"], t: EngineTxn) => {
    let b = batches.get(key);
    if (!b) batches.set(key, (b = { key, ref, refType, accountId: t.accountId, rows: [], net: 0, lastDate: t.date }));
    b.rows.push(t);
    b.net = r2(b.net + signedNet(t));
    if (t.date > b.lastDate) b.lastDate = t.date;
  };
  for (const t of settleable) {
    if (t.locked) continue;
    if (t.utr) add(`utr:${t.accountId}:${t.utr}`, t.utr, "utr", t);
    else if (t.settlementId) add(`sid:${t.accountId}:${t.settlementId}`, t.settlementId, "settlement_id", t);
    else add(`day:${t.accountId}:${dayKey(t.date)}`, null, "day", t);
  }

  // Reference batches first (high confidence), then amount/date batches oldest first.
  const ordered = [...batches.values()].sort((a, b) => (a.refType === "day" ? 1 : 0) - (b.refType === "day" ? 1 : 0) || a.lastDate.getTime() - b.lastDate.getTime());

  for (const b of ordered) {
    if (b.net <= 0) continue; // net-negative day (refunds > payments) — gateways recover it from the next payout
    let bank: EngineTxn | undefined;
    let rule: EngineMatch["rule"] = "amount_date";

    if (b.ref) {
      const ref = b.ref.toUpperCase();
      bank = bankCredits.find((c) => !usedBank.has(c.id) && bankAllowed(b.accountId, c) && (c.utr === ref || (c.description ?? "").toUpperCase().includes(ref) || c.reference?.toUpperCase() === ref));
      if (bank) rule = b.refType === "utr" ? "utr" : "settlement_id";
    }
    if (!bank) {
      // Amount + date: credit of the batch's net between the last payment date and T + settlementDays + window.
      const from = startOfDay(b.lastDate).getTime();
      const to = from + (cycle(b.accountId) + 1 + s.dateWindowDays) * DAY + DAY - 1; // +1: a Sunday inside the cycle
      const candidates = bankCredits
        .filter((c) => !usedBank.has(c.id) && bankAllowed(b.accountId, c) && c.date.getTime() >= from && c.date.getTime() <= to && Math.abs(c.amount - b.net) <= s.amountTolerance)
        .sort((x, y) => x.date.getTime() - y.date.getTime());
      // Prefer credits whose narration names a gateway.
      bank = candidates.find((c) => GATEWAY_WORDS.test(c.description ?? "")) ?? candidates[0];
    }

    if (bank) {
      usedBank.add(bank.id);
      const diff = r2(bank.amount - b.net);
      const ok = Math.abs(diff) <= s.amountTolerance;
      const confidence = rule === "amount_date" ? (b.refType === "day" ? 75 : 80) : ok ? 100 : 90;
      matches.push({ rule, confidence, gatewayIds: b.rows.map((r) => r.id), bankId: bank.id, expected: b.net, received: bank.amount, difference: diff });
      if (!ok) {
        flag({
          type: "amount_mismatch", severity: Math.abs(diff) > 1000 ? "high" : "medium", amount: Math.abs(diff),
          title: `Settlement ${diff < 0 ? "short" : "excess"} by ${inr(Math.abs(diff))}`,
          detail: `${acc.get(b.accountId)?.name ?? "Gateway"} batch ${b.ref ?? dayKey(b.lastDate)}: expected ${inr(b.net)} from ${b.rows.length} transaction(s), bank received ${inr(bank.amount)} on ${dayKey(bank.date)}.`,
          transactionId: bank.id, relatedIds: b.rows.map((r) => r.id), key: `amount_mismatch:${bank.id}`,
          recoverable: diff < 0 ? Math.abs(diff) : 0, leakage: diff < 0 ? "gateway" : "none",
        });
      }
      // Delayed: credited after T + N business days (Sundays don't count).
      const due = addBusinessDays(startOfDay(b.lastDate), cycle(b.accountId));
      const late = businessDaysBetween(due, startOfDay(bank.date));
      if (late >= 1) {
        flag({
          type: "delayed_settlement", severity: late >= 3 ? "medium" : "low", amount: b.net,
          title: `Settlement ${late} business day${late > 1 ? "s" : ""} late${b.ref ? ` (${b.ref})` : ""}`,
          detail: `${acc.get(b.accountId)?.name ?? "Gateway"}: ${inr(b.net)} for payments up to ${dayKey(b.lastDate)} was due by ${dayKey(due)} (T+${cycle(b.accountId)}) but reached the bank on ${dayKey(bank.date)}.`,
          transactionId: bank.id, relatedIds: b.rows.map((r) => r.id), key: `delayed_settlement:${bank.id}`,
        });
      }
      continue;
    }

    // Unmatched batch: missing only if overdue AND the bank statement already covers the expected date.
    const due = addBusinessDays(startOfDay(b.lastDate), cycle(b.accountId));
    const covered = bankCoverage(b.accountId);
    if (due < startOfDay(today) && covered && covered >= new Date(due.getTime() + s.dateWindowDays * DAY)) {
      flag({
        type: "missing_settlement", severity: b.net > 50_000 ? "high" : "medium", amount: b.net,
        title: b.ref ? `Settlement ${b.ref} not received` : `Payments of ${dayKey(b.lastDate)} not settled`,
        detail: `${acc.get(b.accountId)?.name ?? "Gateway"}: ${b.rows.length} transaction(s) worth ${inr(b.net)} net were due by ${dayKey(due)} but no matching bank credit was found (bank statement covers up to ${dayKey(covered)}).`,
        transactionId: b.rows[0].id, relatedIds: b.rows.map((r) => r.id), key: `missing_settlement:${b.key}`,
        recoverable: b.net, leakage: "gateway",
      });
    }
  }

  // ---- 2. Duplicate payments ----
  const payments = gateway.filter((t) => t.kind === "payment" && t.status === "success");
  const refundsByOrder = new Map<string, number>();
  for (const t of gateway) if ((t.kind === "refund") && t.status === "success" && t.orderId) refundsByOrder.set(t.orderId, r2((refundsByOrder.get(t.orderId) ?? 0) + t.amount));
  const flagged = new Set<string>();
  const dupGroups: EngineTxn[][] = [];
  const byOrder = new Map<string, EngineTxn[]>();
  for (const p of payments) if (p.orderId) byOrder.set(p.orderId, [...(byOrder.get(p.orderId) ?? []), p]);
  for (const g of byOrder.values()) if (g.length > 1) { dupGroups.push(g); g.forEach((t) => flagged.add(t.id)); }
  // Same customer + same amount within the window, on any gateway (customer paid twice through two checkouts).
  const byCustAmt = new Map<string, EngineTxn[]>();
  for (const p of payments) if (p.customer && !flagged.has(p.id)) {
    const k = `${p.customer.toLowerCase()}|${p.amount}`;
    byCustAmt.set(k, [...(byCustAmt.get(k) ?? []), p]);
  }
  for (const g of byCustAmt.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => a.date.getTime() - b.date.getTime());
    let cluster: EngineTxn[] = [g[0]];
    for (let i = 1; i <= g.length; i++) {
      if (i < g.length && g[i].date.getTime() - cluster[cluster.length - 1].date.getTime() <= s.duplicateWindowMin * 60_000) cluster.push(g[i]);
      else { if (cluster.length > 1) dupGroups.push(cluster); if (i < g.length) cluster = [g[i]]; }
    }
  }
  for (const g of dupGroups) {
    const extra = r2(g.slice(1).reduce((sum, t) => sum + t.amount, 0));
    const refunded = g[0].orderId ? refundsByOrder.get(g[0].orderId) ?? 0 : 0;
    const ids = g.map((t) => t.id).sort();
    flag({
      type: "duplicate_payment", severity: refunded >= extra ? "low" : "high", amount: extra,
      title: `${g.length} payments for ${g[0].orderId ? `order ${g[0].orderId}` : g[0].customer}${refunded >= extra ? " (refunded)" : ""}`,
      detail: `${g.length} successful payments of ${g.map((t) => inr(t.amount)).join(" + ")} (${g.map((t) => t.reference ?? t.id).join(", ")}). ${refunded >= extra ? `${inr(refunded)} already refunded.` : `Refund ${inr(extra)} to the customer or confirm it was intended.`}`,
      transactionId: g[1].id, relatedIds: ids, key: `duplicate_payment:${ids.join(",")}`,
      recoverable: refunded >= extra ? 0 : r2(extra - refunded), leakage: refunded >= extra ? "none" : "customer",
    });
  }

  // ---- 3. Refunds & chargebacks ----
  const paymentByOrder = new Map<string, EngineTxn>();
  for (const p of payments) if (p.orderId && !paymentByOrder.has(p.orderId)) paymentByOrder.set(p.orderId, p);
  for (const t of gateway) {
    if (t.kind !== "refund" && t.kind !== "chargeback") continue;
    const orig = t.orderId ? paymentByOrder.get(t.orderId) : undefined;
    const over = orig && t.amount > orig.amount + s.amountTolerance;
    flag({
      type: "refund", severity: t.kind === "chargeback" || over ? "high" : !orig ? "medium" : "low", amount: t.amount,
      title: `${t.kind === "chargeback" ? "Chargeback" : t.status === "failed" ? "Failed refund" : "Refund"} of ${inr(t.amount)}${t.orderId ? ` on order ${t.orderId}` : ""}`,
      detail: over ? `Refund is more than the original payment of ${inr(orig!.amount)}.` : orig ? `Original payment ${orig.reference ?? orig.id} of ${inr(orig.amount)} on ${dayKey(orig.date)}.` : "No original payment found in imported gateway data.",
      transactionId: t.id, relatedIds: orig ? [orig.id] : [], key: `refund:${t.id}`,
      recoverable: t.kind === "chargeback" ? t.amount : over ? r2(t.amount - orig!.amount) : 0,
      leakage: t.kind === "chargeback" ? "chargeback" : over ? "gateway" : "none",
    });
  }

  // ---- 4. Failed transactions ----
  const successOrders = new Set(payments.map((p) => p.orderId).filter(Boolean));
  for (const t of gateway) {
    if (t.status !== "failed" || t.kind !== "payment") continue;
    if (t.utr || t.settlementId) {
      flag({
        type: "failed_but_settled", severity: "high", amount: t.amount, title: `Failed payment ${t.reference ?? ""} appears in a settlement`.trim(),
        detail: `Marked failed but carries settlement ${t.utr ?? t.settlementId}. Check with the gateway whether the customer was charged.`,
        transactionId: t.id, relatedIds: [], key: `failed_but_settled:${t.id}`,
        recoverable: t.amount, leakage: "customer",
      });
      continue;
    }
    const retried = t.orderId && successOrders.has(t.orderId);
    flag({
      type: "failed_transaction", severity: retried ? "low" : "medium", amount: t.amount,
      title: `Failed payment of ${inr(t.amount)}${t.orderId ? ` for order ${t.orderId}` : ""}`,
      detail: retried ? "Customer retried and the order was paid." : `Not retried. ${t.customer ? `Follow up with ${t.customer}.` : ""}`.trim(),
      transactionId: t.id, relatedIds: [], key: `failed_transaction:${t.id}`,
    });
  }

  // ---- 5. Gateway-looking bank credits nobody explains ----
  for (const c of bankCredits) {
    if (usedBank.has(c.id) || !GATEWAY_WORDS.test(c.description ?? "")) continue;
    flag({
      type: "unmatched_credit", severity: "medium", amount: c.amount, title: `Unmatched settlement credit of ${inr(c.amount)}`,
      detail: `"${c.description}" on ${dayKey(c.date)} does not match any imported gateway settlement. Import the gateway report for this period or match it manually.`,
      transactionId: c.id, relatedIds: [], key: `unmatched_credit:${c.id}`,
    });
  }

  // ---- 6. Fees above the contracted MDR + GST, grouped per gateway per day ----
  const feeTol = (s.feeTolerancePct ?? 5) / 100;
  type FeeGroup = { accountId: string; day: string; over: number; expected: number; charged: number; ids: string[]; worst: { t: EngineTxn; exp: number; over: number } | null };
  const feeGroups = new Map<string, FeeGroup>();
  for (const t of payments) {
    const a = acc.get(t.accountId);
    const rate = contractedRate(a, t.method ?? null);
    if (rate === null || t.fee <= 0) continue;
    const expected = r2(t.amount * (rate / 100) * (1 + (a?.gstOnFee ?? 18) / 100));
    const over = r2(t.fee - expected);
    if (over <= Math.max(0.5, expected * feeTol)) continue;
    const k = `${t.accountId}:${dayKey(t.date)}`;
    const g: FeeGroup = feeGroups.get(k) ?? { accountId: t.accountId, day: dayKey(t.date), over: 0, expected: 0, charged: 0, ids: [], worst: null };
    g.over = r2(g.over + over); g.expected = r2(g.expected + expected); g.charged = r2(g.charged + t.fee); g.ids.push(t.id);
    if (!g.worst || over > g.worst.over) g.worst = { t, exp: expected, over };
    feeGroups.set(k, g);
  }
  for (const [k, g] of feeGroups) {
    const a = acc.get(g.accountId);
    const w = g.worst!;
    flag({
      type: "fee_discrepancy", severity: g.over > 5000 ? "high" : g.over > 500 ? "medium" : "low", amount: g.over,
      title: `Fees overcharged by ${inr(g.over)} on ${g.day}`,
      detail: `${a?.name ?? "Gateway"}: ${g.ids.length} payment(s) were charged ${inr(g.charged)} in MDR + GST against ${inr(g.expected)} at the contracted rate. Largest: ${w.t.reference ?? w.t.id} (${inr(w.t.amount)}${w.t.method ? `, ${w.t.method}` : ""}) charged ${inr(w.t.fee)}, expected ${inr(w.exp)}.`,
      transactionId: w.t.id, relatedIds: g.ids, key: `fee_discrepancy:${k}`,
      recoverable: g.over, leakage: "gateway",
    });
  }

  // ---- Stats ----
  const matchedIds = new Set(matches.flatMap((m) => m.gatewayIds));
  const lockedRows = settleable.filter((t) => t.locked);
  const matchedRows = matchedIds.size + lockedRows.length;
  const settledAmount = r2(matches.reduce((sum, m) => sum + m.received, 0));
  const pendingAmount = r2(settleable.filter((t) => !t.locked && !matchedIds.has(t.id)).reduce((sum, t) => sum + signedNet(t), 0));
  return {
    matches, exceptions,
    stats: {
      gatewayRows: settleable.length, matchedRows, matchRate: settleable.length ? Math.round((matchedRows / settleable.length) * 1000) / 10 : 0, settledAmount, pendingAmount,
      leakage: r2(exceptions.reduce((sum, e) => sum + (e.leakage === "none" ? 0 : e.recoverable), 0)),
    },
  };
}

/** Contracted MDR % for a payment method: per-method override (matched loosely: "credit_card" → "card"), else the account default. */
export function contractedRate(a: EngineAccount | undefined, method: string | null): number | null {
  if (!a) return null;
  let rates: Record<string, number> = {};
  if (typeof a.mdrRates === "string") {
    try { rates = JSON.parse(a.mdrRates || "{}"); } catch { rates = {}; }
  } else if (a.mdrRates) rates = a.mdrRates;
  if (method) {
    const m = method.toLowerCase();
    const keys = Object.keys(rates);
    const key = keys.find((k) => m === k.toLowerCase()) ?? keys.find((k) => m.includes(k.toLowerCase()) || k.toLowerCase().includes(m));
    if (key !== undefined && typeof rates[key] === "number") return rates[key];
  }
  return typeof a.mdrRate === "number" ? a.mdrRate : null;
}

/** Adds N business days (Mon–Sat; Indian banks settle on Saturdays, not Sundays). */
export function addBusinessDays(d: Date, n: number) {
  let x = new Date(d);
  for (let i = 0; i < n; ) { x = new Date(x.getFullYear(), x.getMonth(), x.getDate() + 1); if (x.getDay() !== 0) i++; }
  return x;
}
/** Business days from `from` to `to` (positive when `to` is later). */
export function businessDaysBetween(from: Date, to: Date) {
  if (to <= from) return 0;
  let n = 0;
  for (let x = new Date(from); x < to; ) { x = new Date(x.getFullYear(), x.getMonth(), x.getDate() + 1); if (x.getDay() !== 0) n++; }
  return n;
}
