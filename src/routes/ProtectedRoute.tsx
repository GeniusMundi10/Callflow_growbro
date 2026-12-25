import type { ReactNode } from "react";
import { LockSimple, PuzzlePiece, type Icon } from "@phosphor-icons/react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { EmptyState } from "../ledger/ui";
import type { Role, User } from "../types";
import { HOME_LABEL, MODULES, blockedBy, homeOf, type Needs } from "./access";

export const LoadingScreen = () => <div role="status" className="lg-solo" style={{ textAlign: "center", fontSize: 14, color: "var(--l-muted)" }}>Loading your Callflow workspace…</div>;

/** A page the person can't open: what it is, why, and a way back to their own home page. It is the page's h1. */
function Closed({ user, icon, title, children }: { user: User; icon: Icon; title: string; children: ReactNode }) {
  return <div className="lg-page"><EmptyState level={1} icon={icon} title={title} action={<Link to={homeOf(user.role)} className="lg-btn" data-v="outline" data-size={38}>Go to {HOME_LABEL[user.role]}</Link>}>{children}</EmptyState></div>;
}

/** Lets one kind of user in. With `module` or `roles`, says why a page is closed instead of leaving it blank. */
export function ProtectedRoute({
  role,
  children,
  ...needs
}: {
  role: Role;
  children: ReactNode;
} & Needs) {
  const { user, loading } = useAuth();
  const { pathname, search } = useLocation();

  if (loading && !user) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== role) {
    return <Navigate to={homeOf(user.role)} replace />;
  }
  // GrowBro's console opens only after the second sign-in step; the address is kept to come back to.
  if (user.needsSecondStep && pathname !== "/platform/verify") return <Navigate to="/platform/verify" replace state={{ from: pathname + search }} />;
  const blocked = blockedBy(user, needs);
  if (blocked === "role") return <Closed user={user} icon={LockSimple} title="You don't have access to this page">It's for {needs.roles?.map((r) => (r === "owner" ? "the owner" : `${r}s`)).join(" and ")} only. Ask them if you need something changed here.</Closed>;
  if (blocked === "module") return <Closed user={user} icon={PuzzlePiece} title={`${MODULES.find((m) => m.key === needs.module)?.label} isn't part of your plan`}>{user.workspace?.role === "owner" ? "Ask GrowBro to switch it on." : "Your company's owner can ask GrowBro to switch it on."}</Closed>;
  if (blocked === "closed") return <Closed user={user} icon={LockSimple} title="This page isn't available">Your company doesn't use it.</Closed>;
  return <>{children}</>;
}
