// Hindi/Urdu script to Latin-script Hinglish, with a code check that nothing was lost, added or changed. The model only changes the
// script; this module makes sure of it. A line that fails the check is tried once more on its own, and if it still fails it keeps
// its original text (a Hindi line is better than a wrong one or a failed call).

/** Hindi (Devanagari) or Urdu (Arabic) letters. The Devanagari full stops (U+0964/0965) are punctuation, not letters. */
export function hasIndicScript(value: string) {
  return /[ऀ-ॣ०-ॿ؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/.test(value);
}

/** The hesitation sounds Scribe writes in Devanagari on their own ("अ", "अअअ", "आ") become "a", "aaa", "aa" in code: the model leaves them as they are. */
export function cleanFillers(text: string) {
  return text.replace(/(?<![ऀ-ॿ])[अआ]+(?![ऀ-ॿ])/g, (run) => [...run].map((letter) => (letter === "आ" ? "aa" : "a")).join(""));
}

const EDGE_PUNCTUATION = /^[\s"'()[\]{}.,?!;:।॥…\-–—]+|[\s"'()[\]{}.,?!;:।॥…\-–—]+$/g;
const tokens = (text: string) => text.split(/\s+/).map((token) => token.replace(EDGE_PUNCTUATION, "")).filter(Boolean);
// An English word, name, code or number: Latin letters or digits and no Hindi/Urdu letters (a mixed token like "va-वो" is transliterated, not protected).
const isProtected = (token: string) => /[A-Za-z0-9]/.test(token) && !hasIndicScript(token);

/**
 * True when `converted` is a faithful script change of `original`: no Hindi/Urdu letters left, about the same number of words,
 * and every English word, name, code and number of the original still there, in the same order (case aside).
 */
export function conversionOk(original: string, converted: string): boolean {
  if (!converted.trim() || hasIndicScript(converted)) return false;
  const before = tokens(original);
  const after = tokens(converted).map((token) => token.toLowerCase());
  if (Math.abs(before.length - after.length) > Math.max(2, Math.ceil(before.length * 0.2))) return false;
  let from = 0;
  for (const token of before.filter(isProtected)) {
    const at = after.indexOf(token.toLowerCase(), from);
    if (at < 0) return false;
    from = at + 1;
  }
  return true;
}

const BATCH_LINES = 40;
const MAX_UNIT_WORDS = 40;
const TARGET_UNIT_WORDS = 35;
const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " ").trim();
const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** A long line goes to the model in sentence groups of about 35 words (a 100-word line comes back unchanged otherwise). */
export function splitLongLine(text: string): string[] {
  if (wordCount(text) <= MAX_UNIT_WORDS) return [text];
  const units: string[] = [];
  let current = "";
  for (const sentence of text.split(/(?<=[.?!।])\s+/)) {
    if (current && wordCount(`${current} ${sentence}`) > TARGET_UNIT_WORDS) { units.push(current); current = sentence; }
    else current = current ? `${current} ${sentence}` : sentence;
  }
  if (current) units.push(current);
  return units;
}

/**
 * Converts the lines that contain Hindi/Urdu script. `run` converts a list of lines in one model call and returns one line per
 * input line (or null if the call failed). Batches go out in parallel; any piece that fails the check is retried alone, once, and
 * keeps its original text if it fails again. Lines without Hindi/Urdu script are never sent to the model.
 */
export async function convertLinesGuarded(texts: string[], run: (lines: string[]) => Promise<string[] | null>): Promise<string[]> {
  const cleaned = texts.map(cleanFillers);
  const needs = cleaned.map((text, index) => (hasIndicScript(text) ? index : -1)).filter((index) => index >= 0);
  if (!needs.length) return cleaned;
  const units = needs.flatMap((line) => splitLongLine(oneLine(cleaned[line])).map((text) => ({ line, text, out: text })));
  const safe = async (lines: string[]) => { try { return await run(lines); } catch { return null; } };
  const failed: typeof units = [];
  const groups: typeof units[] = [];
  for (let at = 0; at < units.length; at += BATCH_LINES) groups.push(units.slice(at, at + BATCH_LINES));
  await Promise.all(groups.map(async (group) => {
    const got = await safe(group.map((unit) => unit.text));
    group.forEach((unit, position) => {
      const candidate = got && got.length === group.length ? got[position] : undefined;
      if (candidate !== undefined && conversionOk(unit.text, candidate)) unit.out = candidate; else failed.push(unit);
    });
  }));
  await Promise.all(failed.map(async (unit) => {
    const got = await safe([unit.text]);
    if (got && got.length === 1 && conversionOk(unit.text, got[0])) unit.out = got[0];
  }));
  const result = [...cleaned];
  for (const line of needs) result[line] = units.filter((unit) => unit.line === line).map((unit) => unit.out).join(" ");
  return result;
}
