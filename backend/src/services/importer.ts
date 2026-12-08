import crypto from "node:crypto";
import { parseCsv } from "./csv";

/** Canonical fields a statement/report column can map to. */
export const FIELDS = ["date", "description", "reference", "amount", "credit", "debit", "fee", "tax", "net", "type", "status", "utr", "settlementId", "orderId", "customer", "method"] as const;
export type Field = (typeof FIELDS)[number];
export type Mapping = Partial<Record<Field, string>>;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Header aliases seen in Indian bank statements and gateway (Razorpay, Cashfree, PayU, Paytm, PhonePe, Stripe) exports. Order matters: first hit wins. */
const ALIASES: Record<Field, string[]> = {
  date: ["date", "txndate", "transactiondate", "trandate", "valuedate", "valuedt", "postingdate", "createdat", "paymentdate", "transactiontime", "addedon", "created", "paymenttime", "txntime"],
  description: ["narration", "description", "particulars", "remarks", "transactionremarks", "details", "transactiondetails", "notes"],
  reference: ["entityid", "paymentid", "cfpaymentid", "mihpayid", "transactionid", "txnid", "chargeid", "refno", "chqrefno", "chequerefno", "referenceno", "refnochequeno", "reference", "id"],
  amount: ["amount", "grossamount", "txnamount", "transactionamount", "paymentamount", "orderamount", "amountinr"],
  credit: ["deposit", "depositamt", "depositamount", "depositamountinr", "credit", "creditamount", "creditamt", "cr"],
  debit: ["withdrawal", "withdrawalamt", "withdrawalamount", "withdrawalamountinr", "debit", "debitamount", "debitamt", "dr"],
  fee: ["fee", "fees", "mdr", "gatewayfee", "servicecharge", "charges", "commission", "pgcharges"],
  tax: ["tax", "gst", "servicetax", "taxonfee", "gstonfee"],
  net: ["netamount", "settledamount", "settlementamount", "netsettlement", "net"],
  type: ["type", "entitytype", "txntype", "transactiontype", "paymenttype", "eventtype"],
  status: ["status", "paymentstatus", "txnstatus", "transactionstatus"],
  utr: ["settlementutr", "utr", "utrno", "utrnumber", "bankreference", "settlementreference", "bankutr"],
  settlementId: ["settlementid", "cfsettlementid", "settlementbatchid", "payoutid", "batchid", "transferid"],
  orderId: ["orderid", "merchantorderid", "orderreceipt", "receipt", "merchanttransactionid", "invoiceid", "txnid"],
  customer: ["email", "customeremail", "customer", "contact", "phone", "customerphone", "vpa", "payervpa"],
  method: ["method", "paymentmethod", "paymentmode", "mode", "instrument"],
};

export function detectFormat(headers: string[]) {
  const h = new Set(headers.map(norm));
  if (h.has("settlementutr") && h.has("entityid")) return "razorpay";
  if (h.has("cfpaymentid") || h.has("cfsettlementid")) return "cashfree";
  if (h.has("mihpayid")) return "payu";
  if (h.has("chargeid") || h.has("balancetransactionid")) return "stripe";
  if ((h.has("withdrawal") || h.has("withdrawalamt") || h.has("withdrawalamountinr") || h.has("debit")) && (h.has("deposit") || h.has("depositamt") || h.has("depositamountinr") || h.has("credit")) && (h.has("narration") || h.has("particulars") || h.has("transactionremarks") || h.has("description") || h.has("remarks"))) return "bank_statement";
  return "generic";
}

/** Picks a column for each field from header aliases. Each column is used once. */
export function detectMapping(headers: string[], source: "bank" | "gateway"): Mapping {
  const normalized = headers.map(norm);
  const used = new Set<number>();
  const m: Mapping = {};
  // Bank statements: credit/debit columns are the amounts; a plain "amount" column is rare.
  const order: Field[] = source === "bank"
    ? ["date", "description", "reference", "credit", "debit", "amount", "utr", "type", "status", "fee", "tax", "net", "settlementId", "orderId", "customer", "method"]
    : ["date", "reference", "amount", "fee", "tax", "net", "type", "status", "utr", "settlementId", "orderId", "customer", "method", "description", "credit", "debit"];
  for (const f of order) {
    for (const alias of ALIASES[f]) {
      const i = normalized.findIndex((h, idx) => !used.has(idx) && h === alias);
      if (i >= 0) { m[f] = headers[i]; used.add(i); break; }
    }
  }
  // "settled_at" is a better date for gateway rows only when no created date exists.
  if (!m.date) {
    const i = normalized.findIndex((h, idx) => !used.has(idx) && (h.includes("date") || h.endsWith("at")));
    if (i >= 0) m.date = headers[i];
  }
  return m;
}

/** Bank statements usually start with a preamble (account holder, period…). The header is the first row with a date column and an amount-ish column. */
export function findHeaderRow(rows: string[][]) {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const n = rows[i].map(norm);
    const hasDate = n.some((h) => ALIASES.date.includes(h));
    const hasAmount = n.some((h) => ALIASES.amount.includes(h) || ALIASES.credit.includes(h) || ALIASES.debit.includes(h));
    if (hasDate && hasAmount) return i;
  }
  return 0;
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

/** Parses dates as Indian statements write them (day first) plus ISO and unix timestamps. Returns null when unreadable. */
export function parseDate(raw: string): Date | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d{10}$/.test(s)) return new Date(Number(s) * 1000);
  if (/^\d{13}$/.test(s)) return new Date(Number(s));
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (m) return local(+m[1], +m[2] - 1, +m[3], m[4], m[5], m[6]);
  m = /^(\d{1,2})[/\-. ](\d{1,2})[/\-. ](\d{2,4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?/i.exec(s);
  if (m) return local(year(m[3]), +m[2] - 1, +m[1], hour(m[4], m[7]), m[5], m[6]);
  m = /^(\d{1,2})[\s\-/]([A-Za-z]{3,4})[A-Za-z]*[\s\-/,]+(\d{2,4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?/i.exec(s);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) return local(year(m[3]), MONTHS[m[2].toLowerCase()], +m[1], hour(m[4], m[7]), m[5], m[6]);
  m = /^([A-Za-z]{3,4})[A-Za-z]*\s+(\d{1,2}),?\s+(\d{4})/.exec(s);
  if (m && MONTHS[m[1].toLowerCase()] !== undefined) return local(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
  return null;
}
const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
const hour = (h?: string, ap?: string) => {
  if (h === undefined) return undefined;
  let n = Number(h);
  if (ap?.toLowerCase() === "pm" && n < 12) n += 12;
  if (ap?.toLowerCase() === "am" && n === 12) n = 0;
  return String(n);
};
function local(y: number, mo: number, d: number, h?: string, mi?: string, se?: string) {
  const dt = new Date(y, mo, d, Number(h ?? 0), Number(mi ?? 0), Number(se ?? 0));
  return isNaN(dt.getTime()) || dt.getMonth() !== mo ? null : dt;
}

/** "₹1,23,456.50", "1,234.00 Cr", "(500.00)", "-250" → signed number. Empty → 0. */
export function parseAmount(raw: string | undefined): number {
  if (!raw) return 0;
  let s = raw.trim();
  if (!s || s === "-") return 0;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  if (/\bdr\.?$/i.test(s)) sign = -1;
  s = s.replace(/(cr|dr)\.?$/i, "").replace(/[₹,\s]|INR|Rs\.?/gi, "");
  const n = Number(s);
  return isNaN(n) ? NaN : Math.round(sign * n * 100) / 100;
}

const GATEWAY_WORDS = /RAZORPAY|CASHFREE|PAYU|STRIPE|PAYTM|PHONEPE|BILLDESK|CCAVENUE|JUSPAY|EASEBUZZ|INSTAMOJO|PINELABS|SETTLEMENT/i;

/** Pulls UTR-looking tokens out of a bank narration, e.g. "NEFT CR-UTIB0000123-RAZORPAY SOFTWARE-AXISN52026120400123". */
export function extractUtr(narration: string): string | null {
  const tokens = narration.toUpperCase().split(/[^A-Z0-9]+/).filter((t) => t.length >= 12 && t.length <= 22 && (t.match(/\d/g)?.length ?? 0) >= 6);
  // IFSC codes (4 letters + 0 + 6 chars) are 11 long so they never match; prefer the longest token.
  return tokens.sort((a, b) => b.length - a.length)[0] ?? null;
}

function gatewayKind(type: string, amountSign: number): string {
  const t = type.toLowerCase();
  if (/refund|reversal/.test(t)) return "refund";
  if (/chargeback|dispute/.test(t)) return "chargeback";
  if (/adjust/.test(t)) return "adjustment";
  if (/fee|charge/.test(t)) return "fee";
  if (/settle|payout|transfer/.test(t)) return "settlement";
  if (!t) return amountSign < 0 ? "refund" : "payment";
  return "payment";
}

function gatewayStatus(raw: string): string {
  const s = raw.toLowerCase();
  if (!s) return "success";
  if (/fail|declin|cancel|error|reject|bounce|drop|abandon|expire|timeout/.test(s)) return "failed";
  if (/pend|authori[sz]ed|initiat|processing|created|incomplete/.test(s)) return "pending";
  return "success"; // captured, success, settled, processed, paid, completed
}

export type NormalizedRow = {
  date: Date; direction: "credit" | "debit"; amount: number; fee: number; net: number; kind: string; status: string;
  reference: string | null; utr: string | null; settlementId: string | null; orderId: string | null; customer: string | null; method: string | null; description: string | null;
  fingerprint: string;
};

export type ParseOutcome = {
  format: string; headers: string[]; mapping: Mapping; rows: NormalizedRow[]; errors: { line: number; message: string }[]; totalRows: number;
};

/** Parses a CSV export into normalized transactions for one account. */
export function parseStatement(text: string, accountId: string, source: "bank" | "gateway", override?: Mapping): ParseOutcome {
  const all = parseCsv(text);
  const headerIdx = findHeaderRow(all);
  const headers = all[headerIdx] ?? [];
  const mapping = { ...detectMapping(headers, source), ...(override ?? {}) };
  for (const k of Object.keys(mapping) as Field[]) if (!mapping[k]) delete mapping[k];
  const col = Object.fromEntries(Object.entries(mapping).map(([f, h]) => [f, headers.indexOf(h!)])) as Partial<Record<Field, number>>;
  const get = (r: string[], f: Field) => (col[f] !== undefined && col[f]! >= 0 ? (r[col[f]!] ?? "").trim() : "");

  const out: NormalizedRow[] = [];
  const errors: ParseOutcome["errors"] = [];
  const seen = new Map<string, number>();
  const body = all.slice(headerIdx + 1);
  if (!mapping.date) errors.push({ line: headerIdx + 1, message: "No date column found — map it manually" });
  if (!mapping.amount && !mapping.credit && !mapping.debit) errors.push({ line: headerIdx + 1, message: "No amount / credit / debit column found — map it manually" });

  body.forEach((r, i) => {
    const line = headerIdx + i + 2;
    if (errors.length && errors[0].line === headerIdx + 1) return;
    const rawDate = get(r, "date");
    // Footer rows ("Opening balance", "Total", "** End of statement **") have no parseable date — skip quietly.
    const date = parseDate(rawDate);
    if (!date) { if (rawDate && r.filter(Boolean).length > 2) errors.push({ line, message: `Unreadable date "${rawDate}"` }); return; }

    let signed: number;
    const amt = parseAmount(get(r, "amount"));
    const cr = parseAmount(get(r, "credit"));
    const dr = parseAmount(get(r, "debit"));
    if (mapping.amount && amt !== 0 && !isNaN(amt)) signed = amt;
    else if (!isNaN(cr) && !isNaN(dr) && (cr !== 0 || dr !== 0)) signed = Math.abs(cr) - Math.abs(dr);
    else { if ([amt, cr, dr].some(isNaN)) errors.push({ line, message: "Unreadable amount" }); return; }

    const description = get(r, "description") || null;
    const typeRaw = get(r, "type");
    let kind: string;
    let direction: "credit" | "debit";
    let status = gatewayStatus(get(r, "status"));
    let fee = Math.abs(parseAmount(get(r, "fee")) || 0) + Math.abs(parseAmount(get(r, "tax")) || 0);
    let utr = get(r, "utr") || null;

    if (source === "bank") {
      direction = signed >= 0 ? "credit" : "debit";
      kind = direction === "credit" && description && GATEWAY_WORDS.test(description) ? "settlement" : direction === "credit" ? "transfer" : "payout";
      utr = utr ?? (description ? extractUtr(description) : null);
      status = "success";
      fee = 0;
    } else {
      kind = gatewayKind(typeRaw, signed);
      // Gateways usually report refunds as positive amounts in a "refund" row.
      direction = kind === "payment" ? "credit" : kind === "adjustment" ? (signed >= 0 ? "credit" : "debit") : "debit";
    }
    const amount = Math.abs(signed);
    const netCol = parseAmount(get(r, "net"));
    const net = mapping.net && !isNaN(netCol) && netCol !== 0 ? Math.abs(netCol) : source === "gateway" && direction === "credit" ? round2(amount - fee) : round2(amount + (source === "gateway" ? fee : 0));

    const reference = get(r, "reference") || null;
    const base = [accountId, date.toISOString(), signed, reference ?? "", description ?? "", kind].join("|");
    const occurrence = (seen.get(base) ?? 0) + 1; // identical lines in one file are kept apart, but re-importing the file dedupes
    seen.set(base, occurrence);

    out.push({
      date, direction, amount, fee: round2(fee), net, kind, status, reference, utr: utr?.toUpperCase() ?? null,
      settlementId: get(r, "settlementId") || null, orderId: get(r, "orderId") || null, customer: get(r, "customer") || null,
      method: get(r, "method")?.toLowerCase() || null, description,
      fingerprint: crypto.createHash("sha1").update(`${base}|${occurrence}`).digest("hex"),
    });
  });

  return { format: detectFormat(headers), headers, mapping, rows: out, errors, totalRows: body.length };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const GATEWAY_FORMATS = new Set(["razorpay", "cashfree", "payu", "stripe"]);
/** A bank statement uploaded to a gateway account (or the reverse) would be misread, so it is refused. */
export function kindMismatch(format: string, kind: "bank" | "gateway", accountName: string): string | null {
  if (kind === "gateway" && format === "bank_statement")
    return `This file looks like a bank statement, but "${accountName}" is a payment gateway. Choose the bank account it belongs to.`;
  if (kind === "bank" && GATEWAY_FORMATS.has(format))
    return `This file looks like a gateway report, but "${accountName}" is a bank account. Choose the gateway it belongs to.`;
  return null;
}
