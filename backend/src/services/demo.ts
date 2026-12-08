import { prisma } from "../lib/db";
import { addDays } from "../lib/util";
import { generateSamples } from "./samples";
import { importStatement, runReconciliation } from "./reconcile";

export const DEMO_TTL_DAYS = 3;

/** Creates the standard sample setup (2 banks, 3 gateways), imports a month of statements and runs reconciliation. */
export async function loadSampleData(orgId: string, seed?: number) {
  const hdfc = await prisma.account.create({ data: { orgId, kind: "bank", name: "HDFC Current ··4521", provider: "hdfc", identifier: "4521" } });
  const icici = await prisma.account.create({ data: { orgId, kind: "bank", name: "ICICI Current ··7788", provider: "icici", identifier: "7788" } });
  const razorpay = await prisma.account.create({ data: { orgId, kind: "gateway", name: "Razorpay – Website", provider: "razorpay", identifier: "acc_N8xQ2", settlesToId: hdfc.id, mdrRate: 2, settlementDays: 2, supportEmail: "settlements@razorpay.example" } });
  const cashfree = await prisma.account.create({ data: { orgId, kind: "gateway", name: "Cashfree – App", provider: "cashfree", identifier: "CF41822", settlesToId: hdfc.id, mdrRate: 1.9, settlementDays: 1, supportEmail: "care@cashfree.example" } });
  const payu = await prisma.account.create({ data: { orgId, kind: "gateway", name: "PayU – Marketplace", provider: "payu", identifier: "8812044", settlesToId: icici.id, mdrRate: 2, settlementDays: 2, supportEmail: "merchantcare@payu.example" } });
  const byKey = { hdfc, icici, razorpay, cashfree, payu };

  const { files } = generateSamples({ seed });
  for (const f of files) await importStatement(orgId, byKey[f.account].id, f.name, f.text);
  return runReconciliation(orgId);
}

export async function createDemoWorkspace(user: { name: string; email: string; passwordHash: string }) {
  const org = await prisma.organization.create({
    data: { name: "Demo – Nova Retail Pvt Ltd", plan: "professional", subscriptionStatus: "active", isDemo: true, demoClaimedAt: new Date(), currentPeriodEnd: addDays(new Date(), DEMO_TTL_DAYS) },
  });
  const u = await prisma.user.create({ data: { orgId: org.id, role: "ADMIN", ...user } });
  await loadSampleData(org.id, Math.floor(Math.random() * 1e9));
  return { org, user: u };
}

export async function cleanupDemoWorkspaces() {
  const { count } = await prisma.organization.deleteMany({ where: { isDemo: true, demoClaimedAt: { lt: addDays(new Date(), -DEMO_TTL_DAYS) } } });
  if (count) console.log(`[demo] removed ${count} expired demo workspace(s)`);
}
