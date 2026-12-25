import { useEffect, useRef, useState } from "react";

const omit = (all: Record<string, string>, key: string) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== key));
const message = (reason: unknown) => (reason instanceof Error && reason.message ? reason.message : "That didn't work. Try again.");

/** Keeps track of what is being saved, one entry per control ("suspend", "module:crm"), so a slow reply to one never touches another.
 * `run` resolves to `{ ok, value }`; it never throws. The caller decides what a late reply may close. */
export function useRuns() {
  const [pending, setPending] = useState<string[]>([]);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = async <T,>(key: string, job: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; message: string }> => {
    setPending((list) => [...list, key]);
    setProblems((all) => omit(all, key));
    try { return { ok: true, value: await job() }; }
    catch (reason) { if (alive.current) setProblems((all) => ({ ...all, [key]: message(reason) })); return { ok: false, message: message(reason) }; }
    finally { if (alive.current) setPending((list) => list.filter((_, at) => at !== list.indexOf(key))); }
  };
  return { run, busy: (key: string) => pending.includes(key), problem: (key: string) => problems[key] ?? null, anyBusy: pending.length > 0, clear: (key: string) => setProblems((all) => omit(all, key)) };
}
