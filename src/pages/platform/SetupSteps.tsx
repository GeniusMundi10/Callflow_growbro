import type { SetupStep, StepKey } from "../../contracts/platform";
import { Button, StatusPill } from "../../ledger/ui";

const LABEL: Record<StepKey, string> = { company: "Company, plan and modules", owner: "Owner's login", defaults: "Teams, deal stages and tags", team: "Team logins", phone: "Phone" };

/** What creating a client does, step by step. A failed step can be retried on its own; finished ones stay. */
export function SetupSteps({ steps, onRetry, busy }: { steps: SetupStep[]; onRetry: (step: StepKey) => void; busy?: boolean }) {
  return <ul className="lg-list" aria-live="polite">{steps.map((step) => <li key={step.key}>
    <div className="grow">
      <span style={{ fontWeight: 500 }}>{LABEL[step.key]}</span>
      {step.state === "failed" ? <span className="lg-fielderr">{step.error ?? "Something went wrong."}</span> : step.detail && <span className="lg-sub">{step.detail}</span>}
    </div>
    {step.state === "failed" && <Button variant="outline" size={34} disabled={busy} aria-label={`Retry: ${LABEL[step.key]}`} onClick={() => onRetry(step.key)}>Retry</Button>}
    <StatusPill status={step.state} label={step.key === "phone" && step.state === "skipped" ? "Set up later" : undefined} />
  </li>)}</ul>;
}
