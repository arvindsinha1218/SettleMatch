const TOKEN_KEY = "settlesense.token";

export const auth = {
  get token() { return localStorage.getItem(TOKEN_KEY); },
  set(token: string) { localStorage.setItem(TOKEN_KEY, token); },
  clear() { localStorage.removeItem(TOKEN_KEY); },
};

export const UPGRADE_EVENT = "settlesense:upgrade-required";

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (auth.token) headers.set("Authorization", `Bearer ${auth.token}`);
  let body = init.body;
  if (init.json !== undefined) { headers.set("Content-Type", "application/json"); body = JSON.stringify(init.json); }
  const res = await fetch(`/api${path}`, { ...init, headers, body });
  if (res.status === 401 && !path.startsWith("/auth/login")) { auth.clear(); location.href = "/login"; }
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
  if (res.status === 402) window.dispatchEvent(new CustomEvent(UPGRADE_EVENT, { detail: (data as any)?.error }));
  if (!res.ok) throw new Error((data as any)?.error ?? res.statusText);
  return data as T;
}

export const post = <T = any>(path: string, json: unknown = {}) => api<T>(path, { method: "POST", json });
export const put = <T = any>(path: string, json: unknown) => api<T>(path, { method: "PUT", json });
export const patch = <T = any>(path: string, json: unknown) => api<T>(path, { method: "PATCH", json });
export const del = <T = any>(path: string) => api<T>(path, { method: "DELETE" });

/** Downloads a protected file (CSV) with the bearer token. */
export async function download(path: string, fallbackName: string) {
  const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${auth.token}` } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({ error: res.statusText }))).error ?? "Download failed");
  const name = /filename="?([^"]+)"?/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

export async function startDemo() {
  const res = await post<{ token: string }>("/auth/demo");
  auth.set(res.token);
}

export const inr = (n: number | null | undefined, decimals = false) =>
  `${(n ?? 0) < 0 ? "−" : ""}₹${Math.abs(n ?? 0).toLocaleString("en-IN", decimals ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`;
export const fmtDate = (d?: string | Date | null) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
export const fmtDay = (d?: string | Date | null) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "—");
export const fmtTime = (d?: string | Date | null) => (d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const EXCEPTION_LABEL: Record<string, string> = {
  missing_settlement: "Missing settlement",
  amount_mismatch: "Short / excess settlement",
  duplicate_payment: "Duplicate payment",
  refund: "Refund / chargeback",
  failed_transaction: "Failed transaction",
  failed_but_settled: "Failed but settled",
  unmatched_credit: "Unmatched bank credit",
  fee_discrepancy: "MDR / GST overcharge",
  delayed_settlement: "Delayed settlement",
};
export const LEAKAGE_LABEL: Record<string, string> = { gateway: "Owed by gateway", customer: "Owed to customer", chargeback: "Chargeback", none: "—" };
export const CASE_STATUS: Record<string, string> = { draft: "Draft", raised: "Raised", in_progress: "In progress", recovered: "Recovered", partially_recovered: "Partially recovered", written_off: "Written off", closed: "Closed" };
export const METHODS = ["card", "upi", "netbanking", "wallet", "emi"] as const;
export const RULE_LABEL: Record<string, string> = { utr: "UTR", settlement_id: "Settlement ID", amount_date: "Amount + date", manual: "Manual" };
export const PROVIDERS = {
  bank: [["hdfc", "HDFC Bank"], ["icici", "ICICI Bank"], ["sbi", "State Bank of India"], ["axis", "Axis Bank"], ["kotak", "Kotak Mahindra"], ["yes", "Yes Bank"], ["idfc", "IDFC First"], ["other", "Other bank"]],
  gateway: [["razorpay", "Razorpay"], ["cashfree", "Cashfree"], ["payu", "PayU"], ["paytm", "Paytm"], ["phonepe", "PhonePe PG"], ["stripe", "Stripe"], ["ccavenue", "CCAvenue"], ["other", "Other gateway"]],
} as const;

// ---- Shared API types ----
export type Me = {
  user: { id: string; name: string; role: string };
  org: { id: string; name: string; isDemo: boolean; demoExpiresAt: string | null; plan: string; subscriptionStatus: string; currentPeriodEnd: string | null };
};
export type Account = {
  id: string; kind: "bank" | "gateway"; name: string; provider: string; identifier: string | null; settlesToId: string | null; settlesTo: { id: string; name: string } | null;
  mdrRate: number | null; mdrRates: string; gstOnFee: number; settlementDays: number | null; supportEmail: string | null;
  txnCount: number; matchedCount: number; firstDate: string | null; lastDate: string | null;
};
export type Txn = {
  id: string; accountId: string; source: "bank" | "gateway"; date: string; direction: "credit" | "debit"; amount: number; fee: number; net: number; kind: string; status: string;
  reference: string | null; utr: string | null; settlementId: string | null; orderId: string | null; customer: string | null; method: string | null; description: string | null; matchId: string | null;
  account: { name: string; provider: string }; match?: { id: string; rule: string; confidence: number; status: string } | null;
};
export type Exception = {
  id: string; type: string; severity: "high" | "medium" | "low"; amount: number; title: string; detail: string | null; status: "open" | "resolved" | "ignored"; note: string | null;
  relatedIds: string; createdAt: string; resolvedAt: string | null; recoverable: number; leakage: "gateway" | "customer" | "chargeback" | "none";
  aiExplanation: string | null; aiAt: string | null; caseId: string | null;
  transaction: { id: string; date: string; reference: string | null; orderId: string | null; utr: string | null; account: { name: string } } | null;
};
export type Plan = { id: string; name: string; tagline: string; priceMonthly: number; priceYearly: number; gateways: number | null; banks: number | null; txnsPerMonth: number | null; ai: boolean; recovery: boolean; highlights: string[] };
export type CaseEvent = { id: string; type: string; text: string; amount: number | null; author: string | null; createdAt: string };
export type RecoveryCase = {
  id: string; number: string; title: string; category: string; status: string; claimAmount: number; recoveredAmount: number; ticketRef: string | null;
  subject: string | null; body: string | null; explanation: string | null; draftEngine: string | null; draftWarnings: string | null;
  followUpAt: string | null; raisedAt: string | null; closedAt: string | null; createdAt: string; updatedAt: string;
  account: { id: string; name: string; provider: string; supportEmail: string | null; identifier: string | null } | null;
};
