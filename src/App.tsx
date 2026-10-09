import { useState } from "react";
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
  const { user } = useAuth();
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

function App() {
  // Capture a "Call via CallFlow" link from Zoho CRM before any login redirect drops the query string.
  useState(() => captureZohoDialFromUrl(window.location.search));
  return (
    <BrowserRouter>
      <ToastProvider>
        <DataProvider>
          <AuthProvider>
            <WebCallProvider>
              <AppRoutes />
            </WebCallProvider>
          </AuthProvider>
        </DataProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;
