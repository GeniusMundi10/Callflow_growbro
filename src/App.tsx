import { useEffect, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { clearLiveCache, queryClient } from "./lib/liveData";
import { startRealtime } from "./lib/realtime";
import { SetupGate } from "./components/SetupGate";
import { agentIdOf, ensureBackgroundSync, stopBackgroundSync } from "./lib/mobileBackground";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import { DataProvider } from "./context/DataContext";
import { WebCallProvider } from "./context/WebCallContext";
import { ProtectedRoute } from "./routes/ProtectedRoute";
import { Login } from "./pages/Login";
import HomePage from "./pages/HomePage";
import AdminDashboard from "./pages/admin/AdminDashboard";
import NumbersPage from "./pages/admin/NumbersPage";
import AgentsPage from "./pages/admin/AgentsPage";
import CallLogsPage from "./pages/admin/CallLogsPage";
import ClientsPage from "./pages/admin/ClientsPage";
import AgentDashboard from "./pages/agent/AgentDashboard";
import ContactsPage from "./pages/agent/ContactsPage";
import ZohoSyncPage from "./pages/admin/ZohoSyncPage";
import { captureZohoDialFromUrl } from "./lib/zohoSync";

function RootRedirect() {
  const { user, loading } = useAuth();
  // While the saved login is being checked we do not know yet: showing the public page here is what caused the flash.
  if (loading) return <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">Loading your CallingFlow workspace…</div>;
  if (!user) return <HomePage />;
  return <Navigate to={user.role === "admin" ? "/admin" : "/agent"} replace />;
}

function AppRoutes() {
  return (
    <Routes>
      {/* <Route path="/" element={<RootRedirect />} /> */}
      <Route path="/" element={<RootRedirect />} />
      <Route path="/login" element={<Login />} />
      <Route path="/home" element={<HomePage />} />

      <Route
        path="/admin"
        element={
          <ProtectedRoute role="admin">
            <AdminDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/numbers"
        element={
          <ProtectedRoute role="admin">
            <NumbersPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/agents"
        element={
          <ProtectedRoute role="admin">
            <AgentsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/calls"
        element={
          <ProtectedRoute role="admin">
            <CallLogsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/clients"
        element={
          <ProtectedRoute role="admin">
            <ClientsPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/admin/zoho"
        element={
          <ProtectedRoute role="admin">
            <ZohoSyncPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/agent"
        element={
          <ProtectedRoute role="sales_agent">
            <AgentDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/agent/calls"
        element={
          <ProtectedRoute role="sales_agent">
            <CallLogsPage agentOnly />
          </ProtectedRoute>
        }
      />
      <Route path="/agent/contacts" element={<ProtectedRoute role="sales_agent"><ContactsPage /></ProtectedRoute>} />
      <Route
        path="/agent/recordings"
        element={
          <ProtectedRoute role="sales_agent">
            <Navigate to="/agent/calls" replace />
          </ProtectedRoute>
        }
      />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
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
          <DataProvider>
            <AuthProvider>
              <LiveData />
              <BackgroundSync />
              <SetupGate>
                <WebCallProvider>
                  <AppRoutes />
                </WebCallProvider>
              </SetupGate>
            </AuthProvider>
          </DataProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
