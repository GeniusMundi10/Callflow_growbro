import { lazy, Suspense, useEffect } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { clearLiveCache, queryClient } from "./lib/liveData";
import { startRealtime } from "./lib/realtime";
import { SetupGate } from "./components/SetupGate";
import { agentIdOf, ensureBackgroundSync, stopBackgroundSync } from "./lib/mobileBackground";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import { WebCallProvider } from "./context/WebCallContext";
import { LoadingScreen, ProtectedRoute } from "./routes/ProtectedRoute";
import { NUMBERS_NEEDS, homeOf } from "./routes/access";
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
const AgentDashboard = lazy(() => import("./pages/agent/AgentDashboard"));
const PersonalContactsPage = lazy(() => import("./pages/agent/PersonalContactsPage"));
const SetPasswordPage = lazy(() => import("./pages/SetPasswordPage"));
const PlatformClientsPage = lazy(() => import("./pages/platform/ClientsPage"));
const NewClientPage = lazy(() => import("./pages/platform/NewClientPage"));
const ClientDetailPage = lazy(() => import("./pages/platform/ClientDetailPage"));
const PlansPage = lazy(() => import("./pages/platform/PlansPage"));
const HealthPage = lazy(() => import("./pages/platform/HealthPage"));
const VerifyPage = lazy(() => import("./pages/platform/VerifyPage"));
const PipelinePage = lazy(() => import("./pages/crm/PipelinePage"));
const TodayPage = lazy(() => import("./pages/crm/TodayPage"));
const SettingsLayout = lazy(() => import("./pages/settings/SettingsLayout"));
const CompanyPage = lazy(() => import("./pages/settings/CompanyPage"));
const PeoplePage = lazy(() => import("./pages/settings/PeoplePage"));
const AiPage = lazy(() => import("./pages/settings/AiPage"));
const PhonePage = lazy(() => import("./pages/settings/PhonePage"));
const BillingPage = lazy(() => import("./pages/settings/BillingPage"));
const TokensPage = lazy(() => import("./pages/dev/TokensPage"));

function RootRedirect() {
  const { user, loading } = useAuth();
  // While the saved login is being checked we do not know yet: showing the public page here is what caused the flash.
  if (loading) return <LoadingScreen />;
  if (!user) return <HomePage />;
  return <Navigate to={homeOf(user.role)} replace />;
}

/** Every page and who may open it. The dev shell renders this too, so a page's gate can be checked without a login. */
export function AppRoutes() {
  return (
    <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="/login" element={<Login />} />
        <Route path="/home" element={<HomePage />} />
        <Route path="/set-password" element={<SetPasswordPage />} />
        {import.meta.env.DEV && <Route path="/dev/tokens" element={<TokensPage />} />}

        <Route element={<ProtectedRoute role="admin"><DashboardLayout /></ProtectedRoute>}>
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/admin/numbers" element={<ProtectedRoute role="admin" {...NUMBERS_NEEDS}><NumbersPage /></ProtectedRoute>} />
          <Route path="/admin/agents" element={<AgentsPage />} />
          <Route path="/admin/calls" element={<CallLogsPage />} />
          <Route path="/admin/clients/:key?" element={<LeadJourneyPage role="admin" />} />
          <Route element={<ProtectedRoute role="admin" module="crm"><Outlet /></ProtectedRoute>}>
            <Route path="/admin/pipeline" element={<PipelinePage />} />
            <Route path="/admin/today" element={<TodayPage />} />
          </Route>
          <Route path="/admin/settings" element={<ProtectedRoute role="admin" roles={["owner", "admin"]}><SettingsLayout /></ProtectedRoute>}>
            <Route index element={<Navigate to="company" replace />} />
            <Route path="company" element={<CompanyPage />} />
            <Route path="people" element={<PeoplePage />} />
            <Route path="ai" element={<ProtectedRoute role="admin" module="ai_insights"><AiPage /></ProtectedRoute>} />
            <Route path="phone" element={<PhonePage />} />
            <Route path="billing" element={<ProtectedRoute role="admin" roles={["owner"]}><BillingPage /></ProtectedRoute>} />
          </Route>
        </Route>

        <Route element={<ProtectedRoute role="sales_agent"><DashboardLayout /></ProtectedRoute>}>
          <Route path="/agent" element={<AgentDashboard />} />
          <Route path="/agent/calls" element={<CallLogsPage agentOnly />} />
          <Route path="/agent/contacts/:key?" element={<LeadJourneyPage role="agent" />} />
          <Route path="/agent/personal" element={<PersonalContactsPage />} />
          <Route path="/agent/recordings" element={<Navigate to="/agent/calls" replace />} />
          <Route element={<ProtectedRoute role="sales_agent" module="crm"><Outlet /></ProtectedRoute>}>
            <Route path="/agent/pipeline" element={<PipelinePage />} />
            <Route path="/agent/today" element={<TodayPage />} />
          </Route>
        </Route>

        <Route path="/platform/verify" element={<ProtectedRoute role="platform"><VerifyPage /></ProtectedRoute>} />
        <Route element={<ProtectedRoute role="platform"><DashboardLayout /></ProtectedRoute>}>
          <Route path="/platform" element={<PlatformClientsPage />} />
          <Route path="/platform/new" element={<NewClientPage />} />
          <Route path="/platform/clients/:id" element={<ClientDetailPage />} />
          <Route path="/platform/plans" element={<PlansPage />} />
          <Route path="/platform/health" element={<HealthPage />} />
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
