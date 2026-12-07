export const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
export const round2 = (n: number) => Math.round(n * 100) / 100;
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Parses ?from=YYYY-MM-DD&to=YYYY-MM-DD (inclusive) into a Prisma date filter. */
export function dateRange(q: Record<string, unknown>) {
  const from = typeof q.from === "string" && q.from ? new Date(`${q.from}T00:00:00`) : undefined;
  const to = typeof q.to === "string" && q.to ? new Date(`${q.to}T23:59:59.999`) : undefined;
  return from || to ? { ...(from && { gte: from }), ...(to && { lte: to }) } : undefined;
}
