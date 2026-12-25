import { useId } from "react";
import type { Plan } from "../../contracts/platform";
import { money } from "../../ledger/format";
import { EmptyState } from "../../ledger/ui";
import { Tag } from "@phosphor-icons/react";

export const planLine = (plan: Plan) => `${plan.price_paise ? `${money(plan.price_paise)} per seat a month` : "Price not set"} · ${plan.included_minutes.toLocaleString("en-IN")} AI minutes`;

export function PlanPicker({ plans, value, onChange, error }: { plans: Plan[]; value: string; onChange: (plan: Plan) => void; error?: string }) {
  const name = useId();
  const open = plans.filter((plan) => plan.active || plan.id === value).sort((a, b) => a.sort - b.sort);
  if (!open.length) return <EmptyState icon={Tag} title="No plans yet">Add a plan first, then come back here.</EmptyState>;
  return <fieldset className="lg-fieldset" aria-describedby={error ? `${name}-e` : undefined}>
    <legend>Plan</legend>
    {open.map((plan) => <label key={plan.id} className="lg-checkrow"><input type="radio" name={name} checked={plan.id === value} onChange={() => onChange(plan)} /><span><b>{plan.name}</b><small className="lg-num">{planLine(plan)}</small></span></label>)}
    {error && <span id={`${name}-e`} className="lg-fielderr" style={{ marginTop: 8 }}>{error}</span>}
  </fieldset>;
}
