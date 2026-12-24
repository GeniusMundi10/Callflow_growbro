import { describe, expect, it } from "vitest";

// Every colour comes from tokens.css through ledger.css. This is what keeps later screens from drifting.
const files = import.meta.glob<string>(["../pages/{platform,settings,crm}/**/*.{ts,tsx,css}", "./*.tsx", "../components/Modal.tsx", "../routes/**/*.{ts,tsx}", "!../**/*.test.*"], { eager: true, query: "?raw", import: "default" });

const HEX = /(?<![&\w])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi;
const FUNCTION = /\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/gi;
// Tailwind colour classes: the stock palette and this app's older theme names (tailwind.config.js).
const TAILWIND = /\b(?:bg|text|border(?:-[xytrbl])?|ring(?:-offset)?|outline|divide(?:-[xy])?|from|via|to|fill|stroke|shadow|accent|caret|decoration|placeholder)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|navy)-\d{2,3}|white|black|ink|canvas|panel|subtle|raised|primary|secondary|muted|faint|line|soft|brand|action|success|warning|danger|insight|info|accent|cobalt|surface)(?:-soft|-dark)?(?:\/\d+)?\b(?!-)/g;

export function colours(source: string) {
  return [HEX, FUNCTION, TAILWIND].flatMap((pattern) => source.match(pattern) ?? []);
}

describe("colours come from the tokens", () => {
  it("finds the files to check", () => { expect(Object.keys(files).length).toBeGreaterThan(10); });
  it.each(Object.entries(files))("%s", (_, source) => { expect(colours(source)).toEqual([]); });
  it("notices each way of writing one", () => {
    expect(colours('color: "#fff"')).toHaveLength(1);
    expect(colours("background: rgba(0, 0, 0, .5)")).toHaveLength(1);
    expect(colours('className="hover:bg-slate-100 text-muted border-line/60"')).toHaveLength(3);
    expect(colours('className="lg-late" href="/a#token=1" // stream #21, border-box, var(--accent)')).toEqual([]);
  });
});
