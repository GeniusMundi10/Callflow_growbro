import { describe, expect, it, vi } from "vitest";
import { planPieces, type Word } from "./scribeChunks.js";
import { PIECE_START_BUDGET_MS, transcribeInPieces, type Checkpoint, type PieceSource } from "./scribeLong.js";

// Synthetic two-person call: A and B alternate turns of about 6 s, one word every 0.4 s. Piece k's speaker ids are swapped on odd pieces.
function conversation(seconds: number): Word[] {
  const words: Word[] = [];
  for (let t = 0, n = 0; t + 0.3 <= seconds; t += 0.4, n += 1) words.push([`w${n}`, Number(t.toFixed(2)), Number((t + 0.3).toFixed(2)), Math.floor(t / 6) % 2 ? "B" : "A"]);
  return words;
}

function source(seconds: number, over: Partial<PieceSource> = {}) {
  const all = conversation(seconds);
  const calls: number[] = [];
  const made: PieceSource = {
    seconds, signature: `sig:${seconds}`,
    wav: (piece) => ({ bytes: new Uint8Array([piece.index]), contentType: "audio/wav", filename: `piece-${piece.index + 1}.wav` }),
    transcribe: async (_file, piece) => {
      calls.push(piece.index);
      const swap = piece.index % 2 === 1;
      return { language: "hin", words: all.filter((w) => w[1] >= piece.start && w[2] <= piece.end).map(([t, s, e, sp]) => [t, s - piece.start, e - piece.start, `speaker_${(sp === "A") === swap ? 1 : 0}`] as Word) };
    },
    convert: async (texts) => texts,
    ...over,
  };
  return { made, calls, all };
}

const NOW = 1_000_000;
const roomy = NOW + 10 * 60_000;
const speakersOf = (text: string) => text.split("\n").map((line) => line.split(": ")[0]);

describe("transcribeInPieces", () => {
  it("transcribes the pieces one after the other, in order, and merges them into one consistent transcript", async () => {
    const { made, calls, all } = source(1560);
    const out = await transcribeInPieces(made, null, roomy, () => NOW);
    expect(out.done).toBe(true);
    expect(calls).toEqual([0, 1, 2, 3, 4]);
    if (!out.done) return;
    expect(out.text.split(/\s+/).filter((w) => /^w\d+$/.test(w))).toEqual(all.map((w) => w[0])); // every word once, in order
    expect(new Set(speakersOf(out.text))).toEqual(new Set(["Speaker 1", "Speaker 2"]));
    expect(out.language).toBe("hin");
    expect(out.links.slice(1).every((link) => link.created === 0)).toBe(true);
  });

  it("hands over with the finished pieces saved when the run is out of time, and the next run resumes at the next piece", async () => {
    const { made, calls } = source(1560);
    let clock = NOW;
    const deadline = NOW + 2 * PIECE_START_BUDGET_MS + 1_000; // room for two pieces
    const slow = { ...made, transcribe: async (file: Parameters<PieceSource["transcribe"]>[0], piece: Parameters<PieceSource["transcribe"]>[1]) => { clock += 25_000; return made.transcribe(file, piece); } };
    const first = await transcribeInPieces(slow, null, deadline, () => clock);
    expect(first.done).toBe(false);
    if (first.done) return;
    expect(first.checkpoint.pieces.map((piece) => piece.index)).toEqual([0, 1]);
    expect(calls).toEqual([0, 1]);

    // the checkpoint survives a round trip through the database (JSON)
    const saved = JSON.parse(JSON.stringify(first.checkpoint)) as Checkpoint;
    const second = await transcribeInPieces(made, saved, roomy, () => NOW);
    expect(calls).toEqual([0, 1, 2, 3, 4]); // pieces 0 and 1 were not sent again
    expect(second.done).toBe(true);

    const whole = await transcribeInPieces(source(1560).made, null, roomy, () => NOW);
    expect(second.done && whole.done && second.text === whole.text).toBe(true); // resuming gives exactly the same transcript
  });

  it("keeps finished pieces when a piece fails, and the retry starts at the failed piece", async () => {
    const { made, calls } = source(900);
    let fail = true;
    const flaky = { ...made, transcribe: async (file: Parameters<PieceSource["transcribe"]>[0], piece: Parameters<PieceSource["transcribe"]>[1]) => { if (piece.index === 2 && fail) throw new Error("ElevenLabs transcription timed out"); return made.transcribe(file, piece); } };
    const error = await transcribeInPieces(flaky, null, roomy, () => NOW).catch((e) => e as Error & { checkpoint: Checkpoint });
    expect((error as Error).message).toContain("timed out");
    const checkpoint = (error as { checkpoint: Checkpoint }).checkpoint;
    expect(checkpoint.pieces.map((piece) => piece.index)).toEqual([0, 1]);
    fail = false;
    const retry = await transcribeInPieces(flaky, checkpoint, roomy, () => NOW);
    expect(retry.done).toBe(true);
    expect(calls).toEqual([0, 1, 2]); // 0 and 1 once; piece 2 failed before it was counted and ran on the retry
  });

  it("asks a piece once more when it ties to the previous one with no evidence, and keeps the better answer", async () => {
    const { made, calls } = source(630);
    let asked = 0;
    const odd = { ...made, transcribe: async (file: Parameters<PieceSource["transcribe"]>[0], piece: Parameters<PieceSource["transcribe"]>[1]) => {
      const answer = await made.transcribe(file, piece);
      if (piece.index === 1 && asked++ === 0) return { ...answer, words: answer.words.filter((w) => w[1] >= 40) }; // first answer has nothing in the first 40 s
      return answer;
    } };
    const out = await transcribeInPieces(odd, null, roomy, () => NOW);
    expect(calls).toEqual([0, 1, 1]);
    expect(out.done && out.links[1].confidence).toBeGreaterThanOrEqual(0.9);
    expect(out.done && out.links[1].created).toBe(0);
  });

  it("does not ask again when there is no time left, or when the previous piece had nothing to match", async () => {
    const { made, calls } = source(630);
    let clock = NOW;
    const weak = { ...made, transcribe: async (file: Parameters<PieceSource["transcribe"]>[0], piece: Parameters<PieceSource["transcribe"]>[1]) => {
      clock += 30_000;
      const answer = await made.transcribe(file, piece);
      return piece.index === 1 ? { ...answer, words: answer.words.filter((w) => w[1] >= 40) } : answer;
    } };
    await transcribeInPieces(weak, null, NOW + 2 * PIECE_START_BUDGET_MS, () => clock);
    expect(calls).toEqual([0, 1]); // out of time after piece 1: no second try
    const silentFirst = source(630, { transcribe: async (_f, piece) => ({ language: null, words: piece.index === 0 ? [] : [["a", 31, 31.5, "x"], ["b", 40, 40.5, "y"]] as Word[] }) });
    const spy = vi.spyOn(silentFirst.made, "transcribe");
    await transcribeInPieces(silentFirst.made, null, roomy, () => NOW);
    expect(spy).toHaveBeenCalledTimes(2); // piece 1 is not repeated: piece 0 left no words to match against
  });

  it("ignores a checkpoint from different audio and starts over", async () => {
    const { made, calls } = source(630);
    const stale: Checkpoint = { v: 3, signature: "other-audio", labels: ["Speaker 1"], pieces: [{ index: 0, lines: [["Speaker 1", "stale"]], tail: [], link: { piece: 0, matched: 0, created: 1, confidence: 1, support: 0, byElimination: false }, language: "en" }] };
    const out = await transcribeInPieces(made, stale, roomy, () => NOW);
    expect(calls).toEqual([0, 1]);
    expect(out.done && out.text.includes("stale")).toBe(false);
  });

  it("runs a short call as a single piece", async () => {
    const { made, calls } = source(200);
    const out = await transcribeInPieces(made, null, roomy, () => NOW);
    expect(calls).toEqual([0]);
    expect(planPieces(200)).toHaveLength(1);
    expect(out.done).toBe(true);
  });

  it("keeps the original text when the Hinglish step throws, and uses what it returns otherwise", async () => {
    const broken = source(200, { convert: async () => { throw new Error("model down"); } });
    const a = await transcribeInPieces(broken.made, null, roomy, () => NOW);
    expect(a.done && a.text.includes("w0")).toBe(true);
    const upper = source(200, { convert: async (texts) => texts.map((text) => text.toUpperCase()) });
    const b = await transcribeInPieces(upper.made, null, roomy, () => NOW);
    expect(b.done && b.text.includes("W0")).toBe(true);
  });

  it("fails as an empty transcript when no piece had any speech", async () => {
    const silent = source(200, { transcribe: async () => ({ words: [], language: null }) });
    await expect(transcribeInPieces(silent.made, null, roomy, () => NOW)).rejects.toThrow("returned an empty transcript");
  });

  it("does not start a piece when less than the budget is left", async () => {
    const { made, calls } = source(900);
    const spy = vi.spyOn(made, "transcribe");
    const out = await transcribeInPieces(made, null, NOW + PIECE_START_BUDGET_MS - 1, () => NOW);
    expect(out.done).toBe(false);
    expect(calls).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });
});
