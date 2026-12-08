import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./index.css";
import { auth } from "./lib/api";
import Layout from "./components/Layout";
import Landing from "./pages/Landing";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Accounts from "./pages/Accounts";
import Imports from "./pages/Imports";
import Transactions from "./pages/Transactions";
import Settlements from "./pages/Settlements";
import Exceptions from "./pages/Exceptions";
import Reports from "./pages/Reports";
import Billing from "./pages/Billing";
import Settings from "./pages/Settings";
import Recovery, { EvidenceReport, RecoveryCaseView } from "./pages/Recovery";
import Leakage from "./pages/Leakage";

const qc = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } });

function Protected({ children }: { children: React.ReactElement }) {
  const { pathname } = useLocation();
  if (auth.token) return children;
  return pathname === "/" ? <Landing /> : <Navigate to="/login" replace />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login mode="login" />} />
          <Route path="/signup" element={<Login mode="register" />} />
          <Route element={<Protected><Layout /></Protected>}>
            <Route index element={<Dashboard />} />
            <Route path="accounts" element={<Accounts />} />
            <Route path="imports" element={<Imports />} />
            <Route path="transactions" element={<Transactions />} />
            <Route path="settlements" element={<Settlements />} />
            <Route path="exceptions" element={<Exceptions />} />
            <Route path="reports" element={<Reports />} />
            <Route path="recovery" element={<Recovery />} />
            <Route path="recovery/:id" element={<RecoveryCaseView />} />
            <Route path="recovery/:id/evidence" element={<EvidenceReport />} />
            <Route path="leakage" element={<Leakage />} />
            <Route path="billing" element={<Billing />} />
            <Route path="settings" element={<Settings />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
