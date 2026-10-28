import { useState } from "react";
import { PencilSimple } from "@phosphor-icons/react";
import { Button } from "../ledger/ui";
import { DIMENSION_LABEL, TAG_DIMENSIONS, defsFor, saveCallTags, type CallTags, type TagDef, type TagDimension } from "../lib/tags";

const labelOf = (defs: TagDef[], dimension: TagDimension, key: string) => defs.find((d) => d.dimension === dimension && d.key === key)?.label ?? key.replaceAll("_", " ");
// Defaults ("no objection", "no follow-up") are the absence of a signal: hidden in compact rows, shown in the editor.
const QUIET = new Set(["none", "no_followup"]);

/** True when TagChips would show something (a call tagged only with defaults shows nothing). */
export const hasVisibleTags = (tags?: CallTags) => Object.values(tags ?? {}).some((keys) => keys?.some((key) => !QUIET.has(key)));

/** Priority order for a call row: what kind of call, what to do about it, what is blocking it. Service and next step come after and mostly land in the "+n". */
export const ROW_TAG_ORDER: TagDimension[] = ["call_type", "lead_action", "objection", "service_line", "next_step"];

/** Compact read-only chips in `dims` order. `max` caps the row; the rest collapse into a "+n" chip: click it to show them in place (click "Less" to fold), or hover to preview. The full set is also in the call's Insights, Call details tab. */
export function TagChips({ tags, defs, max = 5, dims = TAG_DIMENSIONS }: { tags?: CallTags; defs: TagDef[]; max?: number; dims?: TagDimension[] }) {
  const [open, setOpen] = useState(false);
  if (!tags) return null;
  const chips = dims.flatMap((dimension) => (tags[dimension] ?? []).filter((key) => !QUIET.has(key)).map((key) => ({ dimension, key })));
  if (!chips.length) return null;
  return <span className="tg-chips" aria-label="Call tags">
    {(open ? chips : chips.slice(0, max)).map(({ dimension, key }) => <span key={`${dimension}:${key}`} className="tg-chip" data-dim={dimension}>{labelOf(defs, dimension, key)}</span>)}
    {chips.length > max && (() => {
      const rest = chips.slice(max).map((c) => labelOf(defs, c.dimension, c.key)).join(", ");
      // stopPropagation: the chips sit inside a clickable call row, and a click here must not open or close the row.
      return <button type="button" className="tg-chip" data-dim="more" aria-expanded={open} title={open ? "Show fewer tags" : rest} aria-label={open ? "Show fewer tags" : `Show ${chips.length - max} more tags: ${rest}`} onClick={(event) => { event.stopPropagation(); setOpen((current) => !current); }}>{open ? "Less" : `+${chips.length - max}`}</button>;
    })()}
  </span>;
}

/** The Tags block of a call's details: every dimension, with an edit mode for people allowed to change them. */
export function TagEditor({ recordingId, tags, defs, canEdit }: { recordingId: string; tags?: CallTags; defs: TagDef[]; canEdit: boolean }) {
  const [editing, setEditing] = useState<TagDimension | null>(null);
  const [draft, setDraft] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = (dimension: TagDimension) => { setEditing(dimension); setDraft(tags?.[dimension] ?? []); setError(null); };
  const toggle = (dimension: TagDimension, key: string) => setDraft((current) => dimension === "call_type" ? [key] : current.includes(key) ? current.filter((k) => k !== key) : [...current, key]);
  const save = async (dimension: TagDimension, value: string[] | null) => {
    setBusy(true);
    setError(null);
    try { await saveCallTags(recordingId, dimension, value); setEditing(null); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to save tags"); }
    finally { setBusy(false); }
  };

  if (!defs.length) return null;
  return <div className="tg-block">
    <span className="cl-labelrow">Tags</span>
    {TAG_DIMENSIONS.map((dimension) => {
      const keys = tags?.[dimension] ?? [];
      const isEditing = editing === dimension;
      return <div key={dimension} className="tg-line">
        <span className="tg-dim">{DIMENSION_LABEL[dimension]}</span>
        {isEditing
          ? <span className="tg-edit" role="group" aria-label={`Edit ${DIMENSION_LABEL[dimension]}`} aria-busy={busy || undefined}>
            <span className="tg-opts">{defsFor(defs, dimension).map((d) => <button key={d.key} type="button" className="tg-chip" data-dim={dimension} aria-pressed={draft.includes(d.key)} disabled={busy} onClick={() => toggle(dimension, d.key)}>{d.label}</button>)}</span>
            <span className="tg-actions">
              <Button variant="outline" sm disabled={busy || !draft.length} onClick={() => void save(dimension, draft)}>{busy ? "Saving…" : "Save"}</Button>
              <Button variant="outline" sm disabled={busy} onClick={() => void save(dimension, null)} title="Remove the manual change and show the AI's tags">Reset to AI</Button>
              <Button variant="outline" sm disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
            </span>
            {error && <span role="alert" className="tg-err">{error}</span>}
          </span>
          : <span className="tg-val">
            {keys.length ? keys.map((key) => <span key={key} className="tg-chip" data-dim={dimension} data-quiet={QUIET.has(key) || undefined}>{labelOf(defs, dimension, key)}</span>) : <span className="tg-none">Not tagged</span>}
            {canEdit && <button type="button" className="tg-pen" aria-label={`Edit ${DIMENSION_LABEL[dimension]}`} onClick={() => open(dimension)}><PencilSimple size={14} /></button>}
          </span>}
      </div>;
    })}
  </div>;
}
