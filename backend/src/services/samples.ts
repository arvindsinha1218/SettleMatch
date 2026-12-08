/**
 * Generates realistic sample exports — HDFC & ICICI bank statements and Razorpay / Cashfree / PayU reports —
 * for the demo workspace, the seed and the "Download sample files" button.
 * Planted issues: a missing Razorpay settlement, a short Cashfree settlement, duplicate payments,
 * refunds, failed payments, a failed-but-settled row, a missing PayU day, an unexplained Paytm credit,
 * Razorpay card fees above the contracted 2% for four days, and late settlements.
 */
import { toCsv } from "./csv";

const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const dmy = (d: Date) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
const dmyShort = (d: Date) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)}`;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dMonY = (d: Date) => `${pad(d.getDate())}-${MON[d.getMonth()]}-${d.getFullYear()}`;
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const dmyTime = (d: Date) => `${dmy(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

type Pay = { id: string; order: string; amount: number; fee: number; tax: number; at: Date; email: string; method: string; status: "success" | "failed"; kind: "payment" | "refund"; batchDay?: number };
type Batch = { day: number; settleOn: Date; utr: string; sid: string; net: number; rows: Pay[] };

export type SampleSet = { files: { name: string; account: "hdfc" | "icici" | "razorpay" | "cashfree" | "payu"; text: string }[] };

export function generateSamples(opts: { days?: number; end?: Date; seed?: number } = {}): SampleSet {
  const rand = rng(opts.seed ?? 20261207);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(rand() * a.length)];
  const days = opts.days ?? 35;
  const end = opts.end ?? new Date(new Date().setHours(0, 0, 0, 0) - DAY); // statements run to yesterday
  const start = new Date(end.getTime() - (days - 1) * DAY);
  const dayDate = (i: number) => new Date(start.getTime() + i * DAY);
  const at = (i: number) => new Date(dayDate(i).getTime() + Math.floor((8 + rand() * 15) * 3600_000));
  const hex = (n: number) => Array.from({ length: n }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[Math.floor(rand() * 34)]).join("");
  const digits = (n: number) => Array.from({ length: n }, () => Math.floor(rand() * 10)).join("");
  const PRICES = [199, 299, 349, 499, 599, 799, 999, 1199, 1499, 1999, 2499, 2999, 3499, 4999, 7499, 9999, 14999, 24999];
  const NAMES = ["aarav", "vivaan", "aditya", "ananya", "diya", "ishaan", "kavya", "rohan", "sneha", "arjun", "meera", "kabir", "priya", "rahul", "neha", "vikram", "pooja", "sahil", "tanvi", "nikhil"];
  const email = () => `${pick(NAMES)}${Math.floor(rand() * 900 + 100)}@${pick(["gmail.com", "yahoo.in", "outlook.com", "rediffmail.com"])}`;
  let orderSeq = 10450;

  // --- Gateway payments ---
  function payments(prefix: string, perDay: [number, number], feeRate: number, failRate: number, methods: string[]) {
    const out: Pay[][] = [];
    for (let i = 0; i < days; i++) {
      const n = perDay[0] + Math.floor(rand() * (perDay[1] - perDay[0]));
      const list: Pay[] = [];
      for (let k = 0; k < n; k++) {
        const amount = pick(PRICES);
        const failed = rand() < failRate;
        const f = failed ? 0 : r2(amount * feeRate);
        list.push({ id: `${prefix}${hex(14)}`, order: `ORD${orderSeq++}`, amount, fee: f, tax: r2(f * 0.18), at: at(i), email: email(), method: pick(methods), status: failed ? "failed" : "success", kind: "payment" });
      }
      out.push(list.sort((a, b) => a.at.getTime() - b.at.getTime()));
    }
    return out;
  }
  const rzp = payments("pay_", [28, 42], 0.02, 0, ["upi", "card", "netbanking", "wallet"]);
  for (let d = 20; d <= 23 && d < days; d++) for (const p of rzp[d]) if (p.method === "card") { p.fee = r2(p.amount * 0.025); p.tax = r2(p.fee * 0.18); }
  const cf = payments("", [14, 24], 0.019, 0.04, ["upi", "credit_card", "debit_card", "net_banking"]);
  const payu = payments("", [6, 12], 0.02, 0.03, ["UPI", "CC", "DC", "NB"]);
  cf.flat().forEach((p) => (p.id = digits(10)));
  payu.flat().forEach((p) => (p.id = digits(11)));

  // Planted duplicates on Razorpay: same order paid twice within minutes (one later refunded).
  const dupDays = [4, 11, 19, 26];
  for (const d of dupDays) {
    const orig = rzp[d][Math.floor(rzp[d].length / 2)];
    rzp[d].push({ ...orig, id: `pay_${hex(14)}`, at: new Date(orig.at.getTime() + 3 * 60_000) });
  }
  // Same customer paying the same amount on Razorpay and Cashfree within 5 minutes.
  { const d = 15; const o = rzp[d][3]; cf[d].push({ ...o, id: digits(10), order: `ORD${orderSeq++}`, at: new Date(o.at.getTime() + 4 * 60_000), fee: r2(o.amount * 0.019), tax: r2(o.amount * 0.019 * 0.18), method: "upi" }); }

  // Refunds (processed 1–3 days after the payment).
  function refunds(list: Pay[][], rate: number, prefix: string) {
    const out: Pay[][] = list.map(() => []);
    list.forEach((dayList, i) => dayList.forEach((p) => {
      if (p.status !== "success" || rand() > rate) return;
      const rd = Math.min(days - 1, i + 1 + Math.floor(rand() * 3));
      const partial = rand() < 0.3;
      out[rd].push({ ...p, id: `${prefix}${hex(14)}`, amount: partial ? r2(p.amount / 2) : p.amount, fee: 0, tax: 0, at: at(rd), kind: "refund" });
    }));
    return out;
  }
  const rzpRefunds = refunds(rzp, 0.015, "rfnd_");
  const cfRefunds = refunds(cf, 0.012, "");
  cfRefunds.flat().forEach((p) => (p.id = digits(10)));
  // Refund the first planted duplicate.
  { const d = dupDays[0]; const dup = rzp[d][rzp[d].length - 1]; rzpRefunds[d + 1].push({ ...dup, id: `rfnd_${hex(14)}`, fee: 0, tax: 0, at: at(d + 1), kind: "refund" }); }

  // --- Settlements (one batch per gateway per day; T+2 Razorpay & PayU, T+1 Cashfree) ---
  function settle(pays: Pay[][], refs: Pay[][], lag: number, utrPrefix: string, sidPrefix: string, lateDays: Record<number, number> = {}): Batch[] {
    const out: Batch[] = [];
    for (let i = 0; i < days; i++) {
      const settleOn = dayDate(i + lag + (lateDays[i] ?? 0));
      if (settleOn > end) break; // not yet settled
      const rows = [...pays[i].filter((p) => p.status === "success"), ...refs[i]];
      const net = r2(rows.reduce((s, p) => s + (p.kind === "payment" ? r2(p.amount - r2(p.fee + p.tax)) : -p.amount), 0));
      out.push({ day: i, settleOn, utr: `${utrPrefix}${settleOn.getFullYear()}${pad(settleOn.getMonth() + 1)}${pad(settleOn.getDate())}${digits(6)}`, sid: `${sidPrefix}${hex(14)}`, net, rows });
      rows.forEach((p) => (p.batchDay = i));
    }
    return out;
  }
  const rzpB = settle(rzp, rzpRefunds, 2, "YESBN5", "setl_", { 7: 3, 24: 2 });
  const cfB = settle(cf, cfRefunds, 1, "ICICN5", "", { 12: 4 });
  const payuB = settle(payu, payu.map(() => []), 2, "HDFCN5", "");
  cfB.forEach((b) => (b.sid = digits(7)));

  // A failed Cashfree payment that nevertheless shows a settlement UTR.
  const fbsDay = cf.findIndex((list, i) => i >= 5 && cfB.some((b) => b.day === i) && list.some((p) => p.status === "failed"));
  const fbs = fbsDay >= 0 ? cf[fbsDay].find((p) => p.status === "failed") : undefined;

  // --- Gateway report CSVs ---
  const rzpBatch = new Map(rzpB.map((b) => [b.day, b]));
  const rzpRows: unknown[][] = [];
  for (let i = 0; i < days; i++) {
    for (const p of [...rzp[i], ...rzpRefunds[i]]) {
      const b = rzpBatch.get(i);
      rzpRows.push([p.id, p.kind, p.kind === "refund" ? p.amount.toFixed(2) : "0", p.kind === "payment" ? r2(p.amount - p.fee - p.tax).toFixed(2) : "0", p.amount.toFixed(2), "INR", p.fee.toFixed(2), p.tax.toFixed(2), b ? 1 : 0, dmyTime(p.at), b ? dmy(b.settleOn) : "", b?.sid ?? "", p.kind === "refund" ? `Refund for ${p.order}` : "", p.order, p.email, p.method, b?.utr ?? ""]);
    }
  }
  const razorpay = toCsv(["entity_id", "type", "debit", "credit", "amount", "currency", "fee", "tax", "settled", "created_at", "settled_at", "settlement_id", "description", "order_id", "email", "method", "settlement_utr"], rzpRows);

  const cfBatch = new Map(cfB.map((b) => [b.day, b]));
  const cfRows: unknown[][] = [];
  for (let i = 0; i < days; i++) {
    for (const p of [...cf[i], ...cfRefunds[i]]) {
      const b = p.status === "success" || p === fbs ? cfBatch.get(i) : undefined;
      cfRows.push([p.id, p.order, p.kind === "refund" ? "REFUND" : "PAYMENT", p.amount.toFixed(2), p.status === "success" ? "SUCCESS" : pick(["FAILED", "FAILED", "USER_DROPPED"]), iso(p.at), p.fee.toFixed(2), p.tax.toFixed(2), b?.sid ?? "", b?.utr ?? "", p.email, p.method]);
    }
  }
  const cashfree = toCsv(["cf_payment_id", "order_id", "Transaction Type", "Transaction Amount", "Payment Status", "Payment Time", "Service Charge", "Service Tax", "cf_settlement_id", "Settlement UTR", "Customer Email", "Payment Mode"], cfRows);

  const payuRows: unknown[][] = [];
  for (let i = 0; i < days; i++) for (const p of payu[i]) payuRows.push([p.id, `TXN${p.order.slice(3)}`, p.amount.toFixed(2), p.status === "success" ? "success" : "failure", iso(p.at), p.fee.toFixed(2), p.tax.toFixed(2), p.email, p.method]);
  const payuCsv = toCsv(["mihpayid", "txnid", "amount", "status", "addedon", "pg_charges", "gst", "email", "mode"], payuRows);

  // --- Bank statements ---
  type BankLine = { date: Date; narration: string; ref: string; dr: number; cr: number };
  const hdfc: BankLine[] = [];
  const icici: BankLine[] = [];
  const missingRzp = rzpB[Math.floor(rzpB.length * 0.45)]?.utr; // never credited
  const shortCf = cfB[Math.floor(cfB.length * 0.6)]?.utr; // credited ₹1,250.40 short
  for (const b of rzpB) if (b.utr !== missingRzp && b.net > 0) hdfc.push({ date: b.settleOn, narration: `NEFT CR-YESB0000001-RAZORPAY SOFTWARE PVT LTD-${b.utr}`, ref: `0000${digits(12)}`, dr: 0, cr: b.net });
  for (const b of cfB) if (b.net > 0) hdfc.push({ date: b.settleOn, narration: `NEFT CR-ICIC0000104-CASHFREE PAYMENTS INDIA PVT-${b.utr}`, ref: `0000${digits(12)}`, dr: 0, cr: b.utr === shortCf ? r2(b.net - 1250.4) : b.net });
  const missingPayuDay = payuB[Math.floor(payuB.length * 0.3)]?.day;
  for (const b of payuB) if (b.day !== missingPayuDay && b.net > 0) icici.push({ date: b.settleOn, narration: `NEFT-HDFC0000240-PAYU PAYMENTS PRIVATE LIMITED-${b.utr.slice(0, 6)}`, ref: "", dr: 0, cr: b.net });
  // Unexplained gateway credit (no Paytm account set up).
  hdfc.push({ date: dayDate(Math.floor(days * 0.7)), narration: `NEFT CR-PYTM0123456-PAYTM PAYMENTS SERVICES LTD-PYTMN5${digits(12)}`, ref: `0000${digits(12)}`, dr: 0, cr: 18_430.55 });
  // Everyday banking noise.
  for (let i = 0; i < days; i++) {
    const d = dayDate(i);
    if (d.getDate() === 1) { hdfc.push({ date: d, narration: "NEFT DR-HDFC0000001-PRESTIGE ESTATES-OFFICE RENT", ref: `N${digits(15)}`, dr: 185_000, cr: 0 }); icici.push({ date: d, narration: "SALARY BATCH DEC PAYROLL", ref: "", dr: 642_300, cr: 0 }); }
    if (d.getDate() === 20) hdfc.push({ date: d, narration: "GST PAYMENT CBIC-CPIN 2612" + digits(10), ref: digits(14), dr: 96_420, cr: 0 });
    if (rand() < 0.35) hdfc.push({ date: d, narration: `IMPS-${digits(12)}-${pick(["AWS INDIA", "GOOGLE CLOUD", "SHIPROCKET", "DELHIVERY", "FRESHWORKS", "ZOHO CORP"])}`, ref: digits(12), dr: r2(2000 + rand() * 60_000), cr: 0 });
    if (rand() < 0.15) icici.push({ date: d, narration: `NEFT-${pick(["SBIN", "UTIB", "KKBK"])}0001234-${pick(["SHARMA TRADERS", "GUPTA ENTERPRISES", "NOVA RETAIL LLP"])}-B2B INVOICE`, ref: "", dr: 0, cr: r2(10_000 + rand() * 150_000) });
    if (rand() < 0.2) icici.push({ date: d, narration: `UPI-${pick(["SWIGGY", "UBER", "AMAZON"])}-${digits(12)}@ybl`, ref: "", dr: r2(150 + rand() * 4000), cr: 0 });
  }
  const sortLines = (l: BankLine[]) => l.sort((a, b) => a.date.getTime() - b.date.getTime());

  let bal = 1_250_000;
  const hdfcRows = sortLines(hdfc).map((l) => { bal = r2(bal + l.cr - l.dr); return [dmyShort(l.date), l.narration, l.ref, dmyShort(l.date), l.dr ? l.dr.toFixed(2) : "", l.cr ? l.cr.toFixed(2) : "", bal.toFixed(2)]; });
  const hdfcCsv =
    `HDFC BANK Ltd.,,,,,,\r\nAccount No :,50200012344521,,,,,\r\nStatement From :,${dmy(start)},To :,${dmy(end)},,,\r\n,,,,,,\r\n` +
    toCsv(["Date", "Narration", "Chq./Ref.No.", "Value Dt", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"], hdfcRows) +
    `,,,,,,\r\nSTATEMENT SUMMARY :-,,,,,,\r\n`;

  bal = 820_000;
  const iciciRows = sortLines(icici).map((l, i) => { bal = r2(bal + l.cr - l.dr); return [i + 1, dMonY(l.date), dMonY(l.date), "-", l.narration, l.dr.toFixed(2), l.cr.toFixed(2), bal.toFixed(2)]; });
  const iciciCsv = `DETAILED STATEMENT,,,,,,,\r\nAccount Number,XXXXXXXX7788,,,,,,\r\n` + toCsv(["S No.", "Value Date", "Transaction Date", "Cheque Number", "Transaction Remarks", "Withdrawal Amount (INR )", "Deposit Amount (INR )", "Balance (INR )"], iciciRows);

  const tag = `${pad(start.getDate())}${MON[start.getMonth()]}-${pad(end.getDate())}${MON[end.getMonth()]}`;
  return {
    files: [
      { name: `hdfc_current_4521_${tag}.csv`, account: "hdfc", text: hdfcCsv },
      { name: `icici_current_7788_${tag}.csv`, account: "icici", text: iciciCsv },
      { name: `razorpay_settlement_recon_${tag}.csv`, account: "razorpay", text: razorpay },
      { name: `cashfree_payments_${tag}.csv`, account: "cashfree", text: cashfree },
      { name: `payu_transactions_${tag}.csv`, account: "payu", text: payuCsv },
    ],
  };
}
