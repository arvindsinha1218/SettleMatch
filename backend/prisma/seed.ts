import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/db";
import { addDays } from "../src/lib/util";
import { loadSampleData } from "../src/services/demo";

const EMAIL = "owner@settlematch.dev";

async function main() {
  await prisma.organization.deleteMany({ where: { users: { some: { email: EMAIL } } } });
  const org = await prisma.organization.create({
    data: { name: "Nova Retail Pvt Ltd", plan: "professional", subscriptionStatus: "trialing", currentPeriodEnd: addDays(new Date(), 14) },
  });
  await prisma.user.create({ data: { orgId: org.id, name: "Priya Sharma", email: EMAIL, passwordHash: await bcrypt.hash("Owner@12345", 10), role: "ADMIN" } });
  const result = await loadSampleData(org.id);
  console.log(`Seeded ${org.name}: match rate ${result.matchRate}%, ${result.matches} settlements matched, ${result.openExceptions} open exceptions (${result.durationMs} ms)`);
  console.log(`Login: ${EMAIL} / Owner@12345`);
}

main().finally(() => prisma.$disconnect());
