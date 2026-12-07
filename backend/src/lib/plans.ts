import { prisma } from "./db";
import { HttpError } from "./auth";

export const TRIAL_DAYS = 14;

export const PLANS = [
  {
    id: "starter", name: "Starter", tagline: "One business, a couple of gateways", priceMonthly: 4999, priceYearly: 49990,
    accounts: 4, txnsPerMonth: 10_000,
    highlights: ["Up to 4 bank / gateway accounts", "10,000 transactions a month", "Auto-matching by UTR, amount and date", "Missing settlement, duplicate, refund and failed-payment alerts", "CSV reconciliation reports"],
  },
  {
    id: "growth", name: "Growth", tagline: "Multi-gateway D2C and SaaS teams", priceMonthly: 14999, priceYearly: 149990,
    accounts: 12, txnsPerMonth: 100_000,
    highlights: ["Up to 12 accounts", "100,000 transactions a month", "Everything in Starter", "Manual match & confirm workflow", "Team members", "Priority email support"],
  },
  {
    id: "enterprise", name: "Enterprise", tagline: "High-volume, many entities", priceMonthly: 30000, priceYearly: 300000,
    accounts: null, txnsPerMonth: null,
    highlights: ["Unlimited accounts", "Unlimited transactions", "Everything in Growth", "Custom statement formats", "Dedicated success manager"],
  },
] as const;

export type PlanId = (typeof PLANS)[number]["id"];
export const planOf = (id: string) => PLANS.find((p) => p.id === id) ?? PLANS[0];

/** Throws 402 when the org cannot add another account. */
export async function assertAccountLimit(orgId: string) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  const plan = planOf(org.plan);
  if (plan.accounts === null) return;
  const n = await prisma.account.count({ where: { orgId } });
  if (n >= plan.accounts) throw new HttpError(402, `The ${plan.name} plan allows ${plan.accounts} accounts. Upgrade to add more.`);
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
