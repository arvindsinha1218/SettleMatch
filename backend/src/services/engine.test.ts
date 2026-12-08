import { test } from "node:test";
import assert from "node:assert/strict";
import { addBusinessDays, businessDaysBetween, contractedRate, reconcile, type EngineTxn, type EngineAccount } from "./engine";
import { extractUtr, parseAmount, parseDate, parseStatement } from "./importer";
import { generateSamples } from "./samples";

const accounts: EngineAccount[] = [
  { id: "bank", kind: "bank", name: "HDFC", settlesToId: null },
  { id: "rzp", kind: "gateway", name: "Razorpay", settlesToId: "bank" },
];
const settings = { amountTolerance: 1, settlementDays: 2, dateWindowDays: 3, duplicateWindowMin: 15, today: new Date(2026, 11, 20) };
let n = 0;
const tx = (p: Partial<EngineTxn>): EngineTxn => ({
  id: `t${++n}`, accountId: "rzp", source: "gateway", date: new Date(2026, 11, 1, 12), direction: "credit", amount: 1000, fee: 23.6, net: 976.4,
  kind: "payment", status: "success", reference: null, utr: null, settlementId: null, orderId: null, customer: null, description: null, locked: false, ...p,
});

test("parses Indian amounts and dates", () => {
  assert.equal(parseAmount("₹1,23,456.50"), 123456.5);
  assert.equal(parseAmount("(500.00)"), -500);
  assert.equal(parseAmount("1,000.00 Dr"), -1000);
  assert.equal(parseDate("04/12/26")?.getDate(), 4);
  assert.equal(parseDate("04/12/26")?.getMonth(), 11);
  assert.equal(parseDate("04-Dec-2026")?.getMonth(), 11);
  assert.equal(parseDate("2026-12-04 18:22:01")?.getHours(), 18);
  assert.equal(parseDate("31/02/2026"), null);
});

test("extracts UTR from bank narration", () => {
  assert.equal(extractUtr("NEFT CR-YESB0000001-RAZORPAY SOFTWARE PVT LTD-YESBN520261204123456"), "YESBN520261204123456");
  assert.equal(extractUtr("UPI-SWIGGY-PAYMENT"), null);
});

test("matches a settlement batch by UTR and flags a short credit", () => {
  const a = tx({ utr: "UTR123456789012" });
  const b = tx({ utr: "UTR123456789012", amount: 500, fee: 11.8, net: 488.2 });
  const bank = tx({ accountId: "bank", source: "bank", amount: 1400, net: 1400, fee: 0, kind: "settlement", date: new Date(2026, 11, 3), description: "NEFT CR-RAZORPAY-UTR123456789012", utr: "UTR123456789012" });
  const r = reconcile([a, b, bank], accounts, settings);
  assert.equal(r.matches.length, 1);
  assert.equal(r.matches[0].rule, "utr");
  assert.equal(r.matches[0].expected, 1464.6);
  assert.ok(r.exceptions.some((e) => e.type === "amount_mismatch" && Math.abs(e.amount - 64.6) < 0.01));
});

test("matches a day batch by amount and date when there is no UTR", () => {
  const a = tx({});
  const bank = tx({ accountId: "bank", source: "bank", amount: 976.4, net: 976.4, fee: 0, kind: "settlement", date: new Date(2026, 11, 3), description: "PAYU PAYMENTS" });
  const r = reconcile([a, bank], accounts, settings);
  assert.equal(r.matches[0]?.rule, "amount_date");
  assert.equal(r.stats.matchRate, 100);
});

test("flags missing settlements only when the bank statement covers the due date", () => {
  const a = tx({ utr: "UTRMISSING000001" });
  const later = tx({ accountId: "bank", source: "bank", amount: 50, net: 50, fee: 0, kind: "transfer", date: new Date(2026, 11, 15), description: "INTEREST" });
  assert.ok(reconcile([a, later], accounts, settings).exceptions.some((e) => e.type === "missing_settlement"));
  assert.ok(!reconcile([a], accounts, settings).exceptions.some((e) => e.type === "missing_settlement"));
});

test("detects duplicate payments, refunds and failed payments", () => {
  const p1 = tx({ orderId: "O1" });
  const p2 = tx({ orderId: "O1", date: new Date(2026, 11, 1, 12, 3) });
  const c1 = tx({ customer: "a@x.com", amount: 499, orderId: "O2" });
  const c2 = tx({ customer: "a@x.com", amount: 499, orderId: "O3", date: new Date(2026, 11, 1, 12, 5) });
  const refund = tx({ kind: "refund", direction: "debit", orderId: "O1", fee: 0, net: 1000 });
  const failed = tx({ status: "failed", orderId: "O9", fee: 0, net: 1000 });
  const r = reconcile([p1, p2, c1, c2, refund, failed], accounts, settings);
  const dups = r.exceptions.filter((e) => e.type === "duplicate_payment");
  assert.equal(dups.length, 2);
  assert.equal(dups.find((d) => d.relatedIds.includes(p1.id))?.severity, "low"); // refunded
  assert.ok(r.exceptions.some((e) => e.type === "refund"));
  assert.ok(r.exceptions.some((e) => e.type === "failed_transaction"));
});

test("every sample file parses without errors", () => {
  for (const f of generateSamples({ seed: 7 }).files) {
    const p = parseStatement(f.text, "acc", ["hdfc", "icici"].includes(f.account) ? "bank" : "gateway");
    assert.deepEqual(p.errors, [], f.name);
    assert.ok(p.rows.length > 20, f.name);
  }
});

test("counts settlement cycles in business days, skipping Sundays", () => {
  const sat = new Date(2026, 11, 5);
  assert.equal(addBusinessDays(sat, 1).getDate(), 7);
  assert.equal(businessDaysBetween(sat, new Date(2026, 11, 9)), 3);
  assert.equal(businessDaysBetween(new Date(2026, 11, 9), sat), 0);
});

test("uses per-method MDR and falls back to the account rate", () => {
  const a: EngineAccount = { id: "g", kind: "gateway", name: "G", settlesToId: null, mdrRate: 2, mdrRates: '{"upi":0,"card":1.9}' };
  assert.equal(contractedRate(a, "UPI"), 0);
  assert.equal(contractedRate(a, "card"), 1.9);
  assert.equal(contractedRate(a, "netbanking"), 2);
  assert.equal(contractedRate({ ...a, mdrRate: null, mdrRates: {} }, "card"), null);
});

test("flags fees above contracted MDR + GST as recoverable from the gateway", () => {
  const accs: EngineAccount[] = [accounts[0], { ...accounts[1], mdrRate: 2, gstOnFee: 18 }];
  const over = tx({ amount: 10000, fee: 295, net: 9705, method: "card", reference: "pay_OVER" });
  const withinTolerance = tx({ amount: 10000, fee: 240, net: 9760, method: "card" });
  const r = reconcile([over, withinTolerance], accs, settings);
  const fee = r.exceptions.filter((e) => e.type === "fee_discrepancy");
  assert.equal(fee.length, 1);
  assert.equal(fee[0].recoverable, 59);
  assert.equal(fee[0].leakage, "gateway");
  assert.deepEqual(fee[0].relatedIds, [over.id]);
  assert.ok(!reconcile([over], accounts, settings).exceptions.some((e) => e.type === "fee_discrepancy"), "no contract rate, no fee check");
});

test("flags settlements credited after the gateway's own T+N cycle", () => {
  const accs: EngineAccount[] = [accounts[0], { ...accounts[1], settlementDays: 1 }];
  const pay = tx({ utr: "UTRLATE000000001" }); // Tue 1 Dec, due Wed 2 Dec
  const bank = tx({ accountId: "bank", source: "bank", amount: 976.4, net: 976.4, fee: 0, kind: "settlement", date: new Date(2026, 11, 4), description: "NEFT CR-RAZORPAY-UTRLATE000000001", utr: "UTRLATE000000001" });
  const r = reconcile([pay, bank], accs, settings);
  const late = r.exceptions.find((e) => e.type === "delayed_settlement");
  assert.ok(late, "delayed settlement flagged");
  assert.match(late.title, /2 business days late/);
  assert.equal(late.recoverable, 0);
  const onTime = reconcile([pay, { ...bank, date: new Date(2026, 11, 2) }], accs, settings);
  assert.ok(!onTime.exceptions.some((e) => e.type === "delayed_settlement"));
});

test("short settlements are owed by the gateway, duplicates are owed to the customer", () => {
  const a = tx({ utr: "UTRSHORT00000001" });
  const bank = tx({ accountId: "bank", source: "bank", amount: 900, net: 900, fee: 0, kind: "settlement", date: new Date(2026, 11, 3), description: "NEFT CR-RAZORPAY-UTRSHORT00000001", utr: "UTRSHORT00000001" });
  const d1 = tx({ customer: "c@x.in", orderId: "ORD1", amount: 499, fee: 11.78, net: 487.22, date: new Date(2026, 11, 1, 10, 0) });
  const d2 = tx({ customer: "c@x.in", orderId: "ORD1", amount: 499, fee: 11.78, net: 487.22, date: new Date(2026, 11, 1, 10, 3) });
  const r = reconcile([a, bank, d1, d2], accounts, settings);
  const short = r.exceptions.find((e) => e.type === "amount_mismatch")!;
  assert.equal(short.leakage, "gateway");
  assert.equal(short.recoverable, 76.4);
  const dup = r.exceptions.find((e) => e.type === "duplicate_payment")!;
  assert.equal(dup.leakage, "customer");
  assert.equal(dup.recoverable, 499);
  assert.equal(r.stats.leakage, 575.4);
});
