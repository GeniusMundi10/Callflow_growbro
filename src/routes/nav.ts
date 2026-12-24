import { AddressBook, Buildings, CalendarCheck, Headset, Kanban, PhoneList, Pulse, Signpost, SquaresFour, Tag, type Icon } from "@phosphor-icons/react";
import { matchPath } from "react-router-dom";
import type { User } from "../types";
import { NUMBERS_NEEDS, blockedBy, type Needs } from "./access";

/** `also` = other paths that belong to this item, so it stays lit on them (a client's page lights "Clients"). */
export type NavItem = { to: string; label: string; short?: string; icon: Icon; end?: boolean; also?: string[] } & Needs;

/** Is the person on this item's page? */
export const isHere = (item: NavItem, pathname: string) => !!matchPath({ path: item.to, end: !!item.end }, pathname) || !!item.also?.some((path) => matchPath({ path, end: false }, pathname));

const overview: NavItem = { to: "/admin", label: "Overview", icon: SquaresFour, end: true };
const calls: NavItem = { to: "/admin/calls", label: "Call logs", icon: PhoneList };
const numbers: NavItem = { to: "/admin/numbers", label: "Numbers & routing", short: "Routing", icon: Signpost };
const agents: NavItem = { to: "/admin/agents", label: "Agents", icon: Headset };
const clients: NavItem = { to: "/admin/clients", label: "Clients", icon: AddressBook };

const agentLinks: NavItem[] = [
  { to: "/agent", label: "Calling desk", icon: Headset, end: true },
  { to: "/agent/calls", label: "Call logs", icon: PhoneList },
  { to: "/agent/contacts", label: "Contacts", icon: AddressBook },
];

// Companies. The first four are what a phone shows; the rest sit behind "More".
const companyLinks: NavItem[] = [
  overview, calls,
  { to: "/admin/pipeline", label: "Pipeline", icon: Kanban, module: "crm" },
  { to: "/admin/today", label: "Today", icon: CalendarCheck, module: "crm" },
  clients, agents,
  { ...numbers, ...NUMBERS_NEEDS },
  // Settings is left out until its pages exist: they all say "being built". The routes stay in App.tsx.
];
const companyAgentLinks: NavItem[] = [
  ...agentLinks,
  { to: "/agent/pipeline", label: "Pipeline", icon: Kanban, module: "crm" },
  { to: "/agent/today", label: "Today", icon: CalendarCheck, module: "crm" },
];
const platformLinks: NavItem[] = [
  { to: "/platform", label: "Clients", icon: Buildings, end: true, also: ["/platform/new", "/platform/clients"] },
  { to: "/platform/plans", label: "Plans", icon: Tag },
  { to: "/platform/health", label: "Health", icon: Pulse },
];

export function linksFor(user: User): NavItem[] {
  if (user.role === "platform") return platformLinks;
  return (user.role === "admin" ? companyLinks : companyAgentLinks).filter((link) => !blockedBy(user, link));
}
