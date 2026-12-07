import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcile, type EngineTxn, type EngineAccount } from "./engine";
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
