import { lazy, Suspense, useEffect, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { clearLiveCache, queryClient } from "./lib/liveData";
import { startRealtime } from "./lib/realtime";
import { SetupGate } from "./components/SetupGate";
import { agentIdOf, ensureBackgroundSync, stopBackgroundSync } from "./lib/mobileBackground";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import { WebCallProvider } from "./context/WebCallContext";
import { ProtectedRoute } from "./routes/ProtectedRoute";
import { DashboardLayout } from "./components/DashboardLayout";
import { PageFallback } from "./components/PageFallback";
// One chunk per page: admins never download agent pages and vice versa; the login screen loads neither.
const Login = lazy(() => import("./pages/Login").then((module) => ({ default: module.Login })));
const HomePage = lazy(() => import("./pages/HomePage"));
const AdminDashboard = lazy(() => import("./pages/admin/AdminDashboard"));
const NumbersPage = lazy(() => import("./pages/admin/NumbersPage"));
const AgentsPage = lazy(() => import("./pages/admin/AgentsPage"));
const CallLogsPage = lazy(() => import("./pages/admin/CallLogsPage"));
const LeadJourneyPage = lazy(() => import("./pages/LeadJourneyPage"));
const ZohoSyncPage = lazy(() => import("./pages/admin/ZohoSyncPage"));
const AgentDashboard = lazy(() => import("./pages/agent/AgentDashboard"));
const PersonalContactsPage = lazy(() => import("./pages/agent/PersonalContactsPage"));
const TokensPage = lazy(() => import("./pages/dev/TokensPage"));
import { captureZohoDialFromUrl } from "./lib/zohoSync";

function RootRedirect() {
  const { user, loading } = useAuth();
  // While the saved login is being checked we do not know yet: showing the public page here is what caused the flash.
  if (loading) return <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">Loading your Callflow workspace…</div>;
  if (!user) return <HomePage />;
  return <Navigate to={user.role === "admin" ? "/admin" : "/agent"} replace />;
}

function AppRoutes() {
  return (
    <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="/login" element={<Login />} />
        <Route path="/home" element={<HomePage />} />
        {import.meta.env.DEV && <Route path="/dev/tokens" element={<TokensPage />} />}

        <Route element={<ProtectedRoute role="admin"><DashboardLayout /></ProtectedRoute>}>
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/admin/numbers" element={<NumbersPage />} />
          <Route path="/admin/agents" element={<AgentsPage />} />
          <Route path="/admin/calls" element={<CallLogsPage />} />
          <Route path="/admin/clients/:key?" element={<LeadJourneyPage role="admin" />} />
          <Route path="/admin/zoho" element={<ZohoSyncPage />} />
        </Route>

        <Route element={<ProtectedRoute role="sales_agent"><DashboardLayout /></ProtectedRoute>}>
          <Route path="/agent" element={<AgentDashboard />} />
          <Route path="/agent/calls" element={<CallLogsPage agentOnly />} />
          <Route path="/agent/contacts/:key?" element={<LeadJourneyPage role="agent" />} />
          <Route path="/agent/personal" element={<PersonalContactsPage />} />
          <Route path="/agent/recordings" element={<Navigate to="/agent/calls" replace />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

function LiveData() {
  const { user, loading } = useAuth();
  useEffect(() => {
    if (user) return startRealtime();
    // Wipe only after session restore finished with no user; wiping earlier would erase the instant-open cache on every start.
    if (!loading) clearLiveCache();
  }, [user, loading]);
  return null;
}

/** Keeps the Android background worker authorised whenever an agent opens the app. */
function BackgroundSync() {
  const { user } = useAuth();
  useEffect(() => {
    if (!user) return;
    const agentId = agentIdOf(user);
    // Only an agent's own phone syncs. Anyone else signing in here (e.g. the super admin) turns the upload off.
    if (agentId) void ensureBackgroundSync(agentId).catch(() => undefined);
    else void stopBackgroundSync().catch(() => undefined);
  }, [user]);
  return null;
}

function App() {
  // Capture a "Call via CallFlow" link from Zoho CRM before any login redirect drops the query string.
  useState(() => captureZohoDialFromUrl(window.location.search));
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <LiveData />
            <BackgroundSync />
            <SetupGate>
              <WebCallProvider>
                <AppRoutes />
              </WebCallProvider>
            </SetupGate>
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
