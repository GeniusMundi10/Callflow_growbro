import { Hammer } from "@phosphor-icons/react";
import { EmptyState, Page } from "../ledger/ui";

/** Stands in for a screen until its stream builds it. */
export function BuildingPage({ title }: { title: string }) {
  return <Page title={title}><EmptyState icon={Hammer} title="This screen is being built" /></Page>;
}
