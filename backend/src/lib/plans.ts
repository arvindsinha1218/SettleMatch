import { prisma } from "./db";
import { HttpError } from "./auth";

export const TRIAL_DAYS = 14;
export const ONBOARDING_FEE = { min: 10_000, max: 30_000 };

export const PLANS = [
  {
    id: "starter", name: "Starter", tagline: "One gateway, basic reconciliation", priceMonthly: 2999, priceYearly: 29990,
    gateways: 1, banks: 2, txnsPerMonth: 10_000, ai: false, recovery: false,
    highlights: ["1 payment gateway, 2 bank accounts", "10,000 transactions a month", "Auto-matching by UTR, amount and date", "Missing settlement, duplicate & refund alerts", "Monthly leakage report"],
  },
  {
    id: "growth", name: "Growth", tagline: "Multi-gateway teams", priceMonthly: 6999, priceYearly: 69990,
    gateways: 3, banks: 5, txnsPerMonth: 50_000, ai: true, recovery: false,
    highlights: ["3 gateways, 5 bank accounts", "50,000 transactions a month", "MDR / GST fee discrepancy checks", "Delayed settlement alerts", "AI explanations for every exception"],
  },
  {
    id: "professional", name: "Professional", tagline: "Find it and get it back", priceMonthly: 14999, priceYearly: 149990,
    gateways: 10, banks: 15, txnsPerMonth: 250_000, ai: true, recovery: true,
    highlights: ["10 gateways, 15 bank accounts", "250,000 transactions a month", "Everything in Growth", "Recovery cases & follow-up tracking", "AI Recovery Assistant & evidence reports"],
  },
  {
    id: "enterprise", name: "Enterprise", tagline: "Custom integrations & reporting", priceMonthly: 29999, priceYearly: 299990,
    gateways: null, banks: null, txnsPerMonth: null, ai: true, recovery: true,
    highlights: ["Unlimited accounts & transactions", "Everything in Professional", "Custom statement formats & integrations", "Custom reports", "Dedicated success manager"],
  },
] as const;

export type PlanId = (typeof PLANS)[number]["id"];
export const planOf = (id: string) => PLANS.find((p) => p.id === id) ?? PLANS[0];

const NEXT_PLAN: Record<string, string> = { ai: "Growth", recovery: "Professional" };

/** Throws 402 when the plan doesn't include a feature. */
export async function assertFeature(orgId: string, feature: "ai" | "recovery") {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { plan: true } });
  const plan = planOf(org.plan);
  if (!plan[feature]) throw new HttpError(402, `${feature === "ai" ? "AI explanations" : "Recovery cases"} are part of the ${NEXT_PLAN[feature]} plan and above. You are on ${plan.name}.`);
}

/** Throws 402 when the org cannot add another account of this kind. */
export async function assertAccountLimit(orgId: string, kind: "bank" | "gateway") {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  const plan = planOf(org.plan);
  const max = kind === "gateway" ? plan.gateways : plan.banks;
  if (max === null) return;
  const n = await prisma.account.count({ where: { orgId, kind } });
  if (n >= max) throw new HttpError(402, `The ${plan.name} plan allows ${max} ${kind} account${max > 1 ? "s" : ""}. Upgrade to add more.`);
}

/** Throws 402 when an import would push this month's transactions past the plan limit, or the trial has ended. */
export async function assertImportAllowed(orgId: string, adding: number) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  if (!org.isDemo && org.subscriptionStatus !== "active" && org.currentPeriodEnd && org.currentPeriodEnd < new Date())
    throw new HttpError(402, "Your trial has ended. Choose a plan to keep importing statements.");
  const plan = planOf(org.plan);
  if (plan.txnsPerMonth === null) return;
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const used = await prisma.transaction.count({ where: { orgId, createdAt: { gte: monthStart } } });
  if (used + adding > plan.txnsPerMonth) throw new HttpError(402, `This import would take you past ${plan.txnsPerMonth.toLocaleString("en-IN")} transactions this month on the ${plan.name} plan.`);
}
