import { describe, expect, it } from "vitest";
import { assembleTranscript, planPieces, stitchPiece, wordsToLines, type Carry, type Word } from "./scribeChunks.js";

// A synthetic two-person call: A and B alternate turns of about 6 s, one word every 0.4 s.
function conversation(seconds: number, speakers = ["A", "B"]) {
  const words: Word[] = [];
  for (let t = 0, n = 0; t + 0.3 <= seconds; t += 0.4, n += 1) words.push([`w${n}`, Number(t.toFixed(2)), Number((t + 0.3).toFixed(2)), speakers[Math.floor(t / 6) % speakers.length]]);
  return words;
}

/** What ElevenLabs would return for each piece: the words inside it, times from the piece start, speaker ids numbered per piece (swapped on odd pieces on purpose). */
function scribePiece(all: Word[], piece: { index: number; start: number; end: number }, swap: boolean): Word[] {
  return all.filter((w) => w[1] >= piece.start && w[2] <= piece.end).map(([text, start, end, speaker]) => { const n = speaker.charCodeAt(0) - 65; return [text, start - piece.start, end - piece.start, `speaker_${swap && n < 2 ? 1 - n : n}`] as Word; });
}

function runAll(all: Word[], total: number, swapEvery = true) {
  const pieces = planPieces(total);
  let carry: Carry = { labels: [], tail: [] };
  const lines = [], links = [];
  for (const piece of pieces) {
    const out = stitchPiece(piece, scribePiece(all, piece, swapEvery && piece.index % 2 === 1), carry);
    carry = out.carry; lines.push(out.lines); links.push(out.link);
  }
  return { pieces, lines, links, text: assembleTranscript(lines) };
}

describe("planPieces", () => {
  it("cuts a 26 minute call into five pieces of 300 s + 30 s overlap, the last one to the end", () => {
    const pieces = planPieces(1560);
    expect(pieces.map((p) => [p.start, p.end])).toEqual([[0, 330], [300, 630], [600, 930], [900, 1230], [1200, 1560]]);
    expect(pieces[1]).toMatchObject({ keepFrom: 315, keepTo: 615, tailFrom: 600 });
    expect(pieces[4]).toMatchObject({ keepFrom: 1215, keepTo: Infinity });
  });
  it("lets a tail under 90 s join the piece before it", () => {
    expect(planPieces(1530).map((p) => [p.start, p.end])).toEqual([[0, 330], [300, 630], [600, 930], [900, 1230], [1200, 1530]]);
    expect(planPieces(1620).map((p) => [p.start, p.end])).toEqual([[0, 330], [300, 630], [600, 930], [900, 1230], [1200, 1530], [1500, 1620]]); // a 120 s tail is its own piece
  });
  it("is a single piece for a call that barely passes the limit", () => {
    expect(planPieces(320)).toHaveLength(1);
    expect(planPieces(320)[0]).toMatchObject({ start: 0, end: 320, keepFrom: 0, keepTo: Infinity });
  });
  it("covers every second of the call exactly once", () => {
    for (const total of [301, 450, 631, 900, 1559, 1621]) {
      const pieces = planPieces(total);
      for (let t = 0; t < total; t += 1.7) expect(pieces.filter((p) => t >= p.keepFrom && t < p.keepTo)).toHaveLength(1);
    }
  });
});

describe("stitching pieces", () => {
  it("keeps the same person under the same label across every piece, even though ElevenLabs swaps the ids", () => {
    const all = conversation(1560);
    const { text, links } = runAll(all, 1560);
    // expected: A is Speaker 1 (spoke first), B is Speaker 2, for every word
    const expected = wordsToLines(all.map(([t, s, e, sp]) => [t, s, e, sp === "A" ? "Speaker 1" : "Speaker 2"] as Word)).map(([sp, t]) => `${sp}: ${t}`).join("\n");
    const stitched = text.split("\n").map((l) => l.split(": ")[0]);
    const want = expected.split("\n").map((l) => l.split(": ")[0]);
    expect(stitched).toEqual(want);
    expect(links.slice(1).every((link) => link.matched === 2 && link.created === 0 && link.confidence >= 0.9)).toBe(true);
  });
  it("does not lose or repeat a word at the cut between pieces", () => {
    const all = conversation(900);
    const words = runAll(all, 900).text.split(/\s+/).filter((w) => /^w\d+$/.test(w));
    expect(words).toEqual(all.map((w) => w[0]));
  });
  it("matches by elimination when only one person spoke in the shared stretch", () => {
    const all = conversation(630).filter((w) => !(w[1] >= 300 && w[1] < 330 && w[3] === "B")); // B silent during the overlap
    const { links } = runAll(all, 630);
    expect(links[1]).toMatchObject({ matched: 2, created: 0, byElimination: true, confidence: 0.7 });
  });
  it("creates new speakers, with zero confidence, when the shared stretch is silent", () => {
    const all = conversation(630).filter((w) => !(w[1] >= 300 && w[1] < 330));
    const { links } = runAll(all, 630);
    expect(links[1].confidence).toBe(0);
    expect(links[1].created).toBeGreaterThan(0);
  });
  it("tolerates a third speaker", () => {
    const all = conversation(630, ["A", "B", "C"]);
    const { text } = runAll(all, 630, false);
    expect(new Set(text.split("\n").map((l) => l.split(": ")[0])).size).toBe(3);
  });
});

describe("lines", () => {
  it("joins a speaker's line that continues across a boundary and attaches punctuation-only tokens", () => {
    expect(assembleTranscript([[["Speaker 1", "hello there"]], [["Speaker 1", "again"], ["Speaker 2", "yes"]]])).toBe("Speaker 1: hello there again\nSpeaker 2: yes");
    expect(wordsToLines([["Ok", 0, 1, "Speaker 1"], ["?", 1, 1.1, "Speaker 1"]])).toEqual([["Speaker 1", "Ok?"]]);
  });
});
