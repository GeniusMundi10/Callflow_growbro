import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthContext } from "../../context/AuthContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import type { User } from "../../types";

// Dev-only harness: renders the shell with a stub user (no network) at /dev/shell?role=admin|agent&at=/admin/calls.
const stub = (role: User["role"]): User => ({ id: "dev", name: role === "admin" ? "Priya Nair" : "Rumman Alam", email: "dev@example.test", role, status: "active", presence: "available", avatarColor: "#F5901E" });
const Page = ({ name }: { name: string }) => <div style={{ padding: 20 }}>{name} page body</div>;

export default function ShellPage() {
  const q = new URLSearchParams(location.search);
  const role = q.get("role") === "agent" ? "sales_agent" : "admin";
  const at = q.get("at") ?? (role === "admin" ? "/admin" : "/agent");
  const value = { user: stub(role), loading: false, login: async () => stub(role), logout: async () => {}, changePassword: async () => {} };
  const paths = role === "admin" ? ["/admin", "/admin/calls", "/admin/numbers", "/admin/agents", "/admin/clients", "/admin/zoho"] : ["/agent", "/agent/calls", "/agent/contacts"];
  return <AuthContext.Provider value={value}>
    <MemoryRouter initialEntries={[at]}>
      <Routes><Route element={<DashboardLayout />}>{paths.map((p) => <Route key={p} path={p} element={<Page name={p} />} />)}</Route></Routes>
    </MemoryRouter>
  </AuthContext.Provider>;
}
