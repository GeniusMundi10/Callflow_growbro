import { describe, expect, it, vi } from "vitest";
import { cleanFillers, conversionOk, convertLinesGuarded, hasIndicScript, splitLongLine } from "./hinglish.js";

describe("conversionOk", () => {
  const hindi = "जी जी, हमारी टीम आपकी मदद कर सकती है। आपका MD-14 का काम 5 महीने में हो जाएगा।";
  it("accepts a faithful script change", () => {
    expect(conversionOk(hindi, "Ji ji, hamari team aapki madad kar sakti hai. Aapka MD-14 ka kaam 5 mahine mein ho jaayega.")).toBe(true);
  });
  it("accepts spelling variants of the Hindi words, since only the script changes", () => {
    expect(conversionOk(hindi, "Ji ji, humaari team aapki madad kar sakti hai. Aapka MD-14 ka kaam 5 mahine mein ho jaayega.")).toBe(true);
  });
  it("rejects a line that still has Hindi or Urdu letters", () => {
    expect(conversionOk(hindi, "Ji ji, हमारी team aapki madad kar sakti hai. Aapka MD-14 ka kaam 5 mahine mein ho jaayega.")).toBe(false);
    expect(conversionOk("جی جی", "جی جی")).toBe(false);
  });
  it("rejects a dropped or added sentence", () => {
    expect(conversionOk(hindi, "Ji ji, hamari team aapki madad kar sakti hai.")).toBe(false);
    expect(conversionOk("हाँ ठीक है", "Haan theek hai, main aapko kal subah document bhej deta hoon")).toBe(false);
  });
  it("rejects a changed digit, code or English word", () => {
    expect(conversionOk(hindi, "Ji ji, hamari team aapki madad kar sakti hai. Aapka MD-15 ka kaam 5 mahine mein ho jaayega.")).toBe(false);
    expect(conversionOk(hindi, "Ji ji, hamari team aapki madad kar sakti hai. Aapka MD-14 ka kaam 6 mahine mein ho jaayega.")).toBe(false);
    expect(conversionOk("हमारी Acme Corporate से", "hamari team Corporate se")).toBe(false);
  });
  it("ignores case and the Devanagari full stop", () => {
    expect(conversionOk("नमस्ते सर मैं acme से बात कर रहा हूँ।", "Namaste sir main Acme se baat kar raha hoon.")).toBe(true);
    expect(hasIndicScript("hello।")).toBe(false);
  });
});

describe("fillers and mixed-script tokens (found on real calls)", () => {
  it("turns Devanagari hesitation sounds standing alone into Latin letters, in code", () => {
    expect(cleanFillers("अ, Very good morning sir")).toBe("a, Very good morning sir");
    expect(cleanFillers("अअअ like कोई बताइए")).toBe("aaa like कोई बताइए");
    expect(cleanFillers("आ गया")).toBe("aa गया");
    expect(cleanFillers("अगर आप आओ")).toBe("अगर आप आओ"); // letters inside real words are untouched
  });
  it("treats a token that mixes Latin and Devanagari as Hindi to convert, not as an English word to keep", () => {
    expect(conversionOk("आपसे पहले documents वगैरह va-वो verify करते हैं", "aapse pehle documents vagairah va-vo verify karte hain")).toBe(true);
  });
});

describe("long lines", () => {
  it("are split at sentence ends into groups of about 35 words, and short lines are left whole", () => {
    const sentence = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ") + ".";
    const long = [sentence(20), sentence(20), sentence(20), sentence(20), sentence(20)].join(" ");
    const units = splitLongLine(long);
    expect(units.length).toBeGreaterThan(1);
    expect(units.every((unit) => unit.split(/s+/).length <= 40)).toBe(true);
    expect(units.join(" ")).toBe(long);
    expect(splitLongLine("हाँ ठीक है")).toEqual(["हाँ ठीक है"]);
  });
});

describe("convertLinesGuarded", () => {
  const echo = (map: Record<string, string>) => async (lines: string[]) => lines.map((line) => map[line] ?? line);

  it("never sends English-only lines to the model", async () => {
    const run = vi.fn(async (lines: string[]) => lines);
    expect(await convertLinesGuarded(["Hello sir", "Good morning."], run)).toEqual(["Hello sir", "Good morning."]);
    expect(run).not.toHaveBeenCalled();
  });
  it("converts only the Hindi lines, in order, one line in and one line out", async () => {
    const run = vi.fn(echo({ "नमस्ते सर": "Namaste sir", "ठीक है": "Theek hai" }));
    expect(await convertLinesGuarded(["नमस्ते सर", "Hello", "ठीक है"], run)).toEqual(["Namaste sir", "Hello", "Theek hai"]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toEqual(["नमस्ते सर", "ठीक है"]);
  });
  it("retries only the line that failed the check, alone, and keeps the original if it still fails", async () => {
    const run = vi.fn(async (lines: string[]) => lines.length === 2 ? ["Namaste sir", "garbage with extra many more words than the input had"] : ["still bad words words words words words"]);
    expect(await convertLinesGuarded(["नमस्ते सर", "ठीक है"], run)).toEqual(["Namaste sir", "ठीक है"]);
    expect(run.mock.calls.map((call) => call[0].length)).toEqual([2, 1]);
  });
  it("keeps every original line when the model call fails or returns the wrong number of lines", async () => {
    expect(await convertLinesGuarded(["नमस्ते सर"], async () => { throw new Error("boom"); })).toEqual(["नमस्ते सर"]);
    expect(await convertLinesGuarded(["नमस्ते सर", "ठीक है"], async (lines) => (lines.length === 1 ? ["much longer than the original line was by far"] : ["only one"]))).toEqual(["नमस्ते सर", "ठीक है"]);
  });
  it("converts a long line in parts and puts it back together, and cleans fillers first", async () => {
    const part = (n: number) => Array.from({ length: 20 }, (_, i) => `हाँ${n}${i}`).join(" ") + "।";
    const line = `अअअ ${[part(1), part(2), part(3), part(4)].join(" ")}`;
    const seen: string[] = [];
    const out = await convertLinesGuarded([line], async (lines) => { seen.push(...lines); return lines.map((l) => l.replace(/[ऀ-ॿ]/g, "x").replace("।", ".")); });
    expect(seen.length).toBeGreaterThan(1);
    expect(seen[0].startsWith("aaa ")).toBe(true);
    expect(out[0].startsWith("aaa x")).toBe(true);
    expect(out[0]).not.toMatch(/[ऀ-ॿ]/);
  });
  it("splits a long list into batches of 40", async () => {
    const lines = Array.from({ length: 95 }, (_, i) => `हाँ ${i + 1}`);
    const run = vi.fn(async (batch: string[]) => batch.map((line) => line.replace("हाँ", "haan")));
    const out = await convertLinesGuarded(lines, run);
    expect(run.mock.calls.map((call) => call[0].length).sort((a, b) => b - a)).toEqual([40, 40, 15]);
    expect(out[94]).toBe("haan 95");
  });
});
