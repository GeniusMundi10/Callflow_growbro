import { useState } from "react";
import { ArrowDown, ArrowUp, Check } from "@phosphor-icons/react";
import { Button } from "../ledger/ui";
import { FUNNEL, STAGES, STAGE_LABEL, type ClientState, type Stage } from "../lib/clientState";
import { saveClientChange, type ClientChange } from "../lib/tags";

const day = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
const fmt = (iso: string) => day.format(new Date(iso));

/** A client's stage in the ordered funnel, how it got there, and what a person can change. Edits are the person's decision; the calls only ever suggest. */
export function ClientStage({ leadKey, state, canEdit, labelOf }: { leadKey: string; state: ClientState; canEdit: boolean; labelOf: (dimension: "objection", key: string) => string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (change: ClientChange) => {
    setBusy(true);
    setError(null);
    try { await saveClientChange(leadKey, change); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to save the change"); }
    finally { setBusy(false); }
  };
  const step = FUNNEL.indexOf(state.stage);
  const offRamp = state.stage === "nurturing" || state.stage === "lost";
  const last = state.history.at(-1);

  return <div className="cs" aria-busy={busy || undefined}>
    <ol className="cs-steps" aria-label="Funnel">
      {FUNNEL.map((stage, i) => <li key={stage} data-state={offRamp ? "idle" : i < step ? "done" : i === step ? "now" : "todo"} aria-current={i === step && !offRamp ? "step" : undefined}><i /><span className="cs-sr">{STAGE_LABEL[stage]}</span></li>)}
    </ol>
    {!offRamp && <p className="cs-step"><b>{STAGE_LABEL[state.stage]}</b> · step {step + 1} of {FUNNEL.length}</p>}
    {offRamp && <p className="cs-off" data-stage={state.stage}>{state.stage === "nurturing" ? "Paused: not ready now. Stay in touch." : "Lost."}</p>}
    {last && !offRamp && <p className="cs-move">{state.movement === "regress" ? <ArrowDown size={13} /> : <ArrowUp size={13} />}{STAGE_LABEL[last.from]} to {STAGE_LABEL[last.to]} on {fmt(last.at)}</p>}

    {state.suggestion && <div className="cs-suggest" role="status">
      <span>You set this client to <b>{STAGE_LABEL[state.stage]}</b>. The latest call ({fmt(state.suggestion.at)}) points to <b>{STAGE_LABEL[state.suggestion.stage]}</b>.</span>
      {canEdit && <span className="cs-actions">
        <Button variant="outline" sm disabled={busy} onClick={() => void run({ op: "reset", dimension: "stage" })}>Use {STAGE_LABEL[state.suggestion.stage]}</Button>
        <Button variant="outline" sm disabled={busy} onClick={() => void run({ op: "set_stage", value: state.stage })}>Keep {STAGE_LABEL[state.stage]}</Button>
      </span>}
    </div>}

    {state.openObjections.length > 0 && <div className="cs-row"><span className="cs-lab">Open objections</span><span className="cs-chips">
      {state.openObjections.map((key) => <span key={key} className="tg-chip" data-dim="objection">{labelOf("objection", key)}{canEdit && <button type="button" className="cs-x" aria-label={`Mark ${labelOf("objection", key)} resolved`} title="Mark resolved" disabled={busy} onClick={() => void run({ op: "resolve_objection", key })}><Check size={12} /></button>}</span>)}
    </span></div>}

    {state.history.length > 0 && <details className="cs-history">
      <summary>Stage history ({state.history.length})</summary>
      <ul>{[...state.history].reverse().map((e) => <li key={`${e.callId}:${e.to}`}><span className="cs-date">{fmt(e.at)}</span> {STAGE_LABEL[e.from]} to {STAGE_LABEL[e.to]} <span className="cs-why">{e.why}{e.agent ? `, ${e.agent}` : ""}</span></li>)}</ul>
    </details>}

    {canEdit && <div className="cs-edit">
      <label className="cs-lab" htmlFor={`stage-${leadKey}`}>Set stage</label>
      <select id={`stage-${leadKey}`} value={state.stage} disabled={busy} onChange={(event) => void run({ op: "set_stage", value: event.target.value as Stage })}>{STAGES.map((stage) => <option key={stage} value={stage}>{STAGE_LABEL[stage]}</option>)}</select>
      {state.stageSource === "manual" && <Button variant="outline" sm disabled={busy} onClick={() => void run({ op: "reset", dimension: "stage" })}>Back to calls</Button>}
    </div>}
    {error && <p role="alert" className="tg-err">{error}</p>}
  </div>;
}
