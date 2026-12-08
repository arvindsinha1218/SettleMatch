import "dotenv/config";
import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { ZodError } from "zod";
import { HttpError, requireAuth } from "./lib/auth";
import authRoutes from "./routes/auth";
import { accounts, imports, transactions } from "./routes/data";
import { billing, dashboard, exceptions, recon, reports, settings } from "./routes/recon";
import { cleanupDemoWorkspaces } from "./services/demo";
import { PLANS } from "./lib/plans";
import { cases, explain, leakage } from "./routes/recovery";

const app = express();
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
app.use(helmet());
app.use(cors({ origin: (process.env.CORS_ORIGIN ?? "http://localhost:5220").split(",") }));
app.use(express.json({ limit: "20mb" })); // statement CSVs are posted as text
app.use(morgan("dev"));

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "settlesense" }));
app.get("/api/plans", (_req, res) => res.json(PLANS));
app.use("/api/auth", authRoutes);
app.use("/api/accounts", requireAuth, accounts);
app.use("/api/imports", requireAuth, imports);
app.use("/api/transactions", requireAuth, transactions);
app.use("/api/recon", requireAuth, recon);
app.use("/api/exceptions", requireAuth, explain);
app.use("/api/exceptions", requireAuth, exceptions);
app.use("/api/cases", requireAuth, cases);
app.use("/api/leakage", requireAuth, leakage);
app.use("/api/dashboard", requireAuth, dashboard);
app.use("/api/reports", requireAuth, reports);
app.use("/api/settings", requireAuth, settings);
app.use("/api/billing", requireAuth, billing);

const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err instanceof ZodError) return res.status(400).json({ error: err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") });
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "File too large (max 20 MB). Split the statement by month." });
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
};
app.use(onError);

const port = Number(process.env.PORT ?? 4500);
app.listen(port, () => console.log(`SettleSense API on http://localhost:${port}`));

cleanupDemoWorkspaces().catch((e) => console.error("[demo]", e));
setInterval(() => cleanupDemoWorkspaces().catch((e) => console.error("[demo]", e)), 3_600_000).unref();
