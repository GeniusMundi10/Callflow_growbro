// Sample data for the dev shell (dev-shell.html), one file per stream. Dev only: the app never imports this folder.
//
// TO SEE YOUR SCREEN HERE, ADD ONE FILE next to this one, e.g. billing.tsx, and export a Fixture as default:
//
//   const billing: Fixture = {
//     setup: (client) => client.setQueryData(["billing"], sample),   // fills the cache, so the real page finds its data
//   };
//   export default billing;
//
// Then open /dev-shell.html?at=/admin/settings/billing. Nothing else needs editing: this file finds yours by itself.
//
// - With only `setup`, the real page from App.tsx is drawn, behind its real access check. Prefer this once a page fetches its own data.
// - With `screens`, that is drawn instead of the page at that path (written as in App.tsx, ":id" included). Use it for a view that takes props;
//   see platform.tsx and crm.tsx. It gets the address's parameters: by convention ?view= is loading | empty | error | long, and nothing is the normal state.
// - Who is signed in: ?role=owner | admin | manager | agent | platform (guessed from the path when left out), ?off=crm,minutes switches modules off,
//   ?real=1 ignores `screens`. All of them are read in ../ShellPage.tsx.
import type { ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";

export interface Fixture {
  setup?: (client: QueryClient, query: URLSearchParams) => void;
  screens?: Record<string, (query: URLSearchParams) => ReactNode>;
}

const files = import.meta.glob<{ default?: Fixture }>(["./*.{ts,tsx}", "!./index.ts"], { eager: true });
/** Files without a default export (plain sample data) are skipped. */
export const fixtures = Object.values(files).flatMap((file) => file.default ?? []);
