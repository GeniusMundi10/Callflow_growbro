// Sequential, resumable transcription of a call in pieces. IO (audio slicing, ElevenLabs, Hinglish conversion, the clock) is injected, so the
// control flow is unit-tested without a network.
//
// Order of work, one piece at a time:
//   1. enough time left in this run? no -> save progress and hand over (the queue wakes the next run at once); yes -> continue
//   2. ElevenLabs transcribes the piece (words, times, its own speaker ids)
//   3. the piece is stitched onto the call so far (speakers matched through the shared stretch, duplicate overlap cut)
//   4. the piece's lines are converted to Latin-script Hinglish (checked line by line)
//   5. the piece is saved in the checkpoint: its final lines, its words in the stretch the next piece repeats, the speaker labels
// A failure keeps every finished piece; the retry starts at the failed one. When the last piece is done the saved pieces are merged.
import { assembleTranscript, planPieces, stitchPiece, type Carry, type Line, type Link, type Piece, type Word } from "./scribeChunks.js";

/** A piece is only started when this much of the run is left: ElevenLabs answers in 10-20 s, the Hinglish step takes up to 15 s more. */
export const PIECE_START_BUDGET_MS = 40_000;
/** A link between two pieces below this is weak: the piece is asked for once more, and the link is logged. */
export const WEAK_LINK_CONFIDENCE = 0.6;

export type PieceResult = { index: number; lines: Line[]; tail: Word[]; link: Link; language: string | null };
export type Checkpoint = { v: 3; signature: string; labels: string[]; pieces: PieceResult[] };
export type Outcome =
  | { done: true; text: string; language: string | null; links: Link[] }
  | { done: false; checkpoint: Checkpoint };

export type PieceSource = {
  seconds: number;
  /** Identifies this audio and its plan; a saved checkpoint from other audio is ignored. */
  signature: string;
  wav(piece: Piece): { bytes: Uint8Array; contentType: string; filename: string };
  transcribe(file: { bytes: Uint8Array; contentType: string; filename: string }, piece: Piece): Promise<{ words: Word[]; language: string | null }>;
  /** Hindi/Urdu lines to Latin-script Hinglish, one line in and one line out. */
  convert(texts: string[]): Promise<string[]>;
};

export function validCheckpoint(value: unknown, signature: string): Checkpoint | null {
  const saved = value as Partial<Checkpoint> | null | undefined;
  if (!saved || saved.v !== 3 || saved.signature !== signature || !Array.isArray(saved.pieces) || !Array.isArray(saved.labels)) return null;
  return saved.pieces.every((piece, index) => piece && piece.index === index && Array.isArray(piece.lines) && Array.isArray(piece.tail)) ? saved as Checkpoint : null;
}

function mostCommon(values: Array<string | null>) {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export async function transcribeInPieces(source: PieceSource, saved: unknown, deadline: number, now: () => number = Date.now): Promise<Outcome> {
  const plan = planPieces(source.seconds);
  const resume = validCheckpoint(saved, source.signature);
  const pieces: PieceResult[] = resume ? resume.pieces.slice(0, plan.length) : [];
  let labels = resume && pieces.length ? resume.labels : [];
  const checkpoint = (): Checkpoint => ({ v: 3, signature: source.signature, labels: [...labels], pieces: [...pieces] });

  for (const piece of plan.slice(pieces.length)) {
    if (deadline - now() < PIECE_START_BUDGET_MS) return { done: false, checkpoint: checkpoint() }; // hand over: progress is saved, the next run continues here
    const carry: Carry = { labels, tail: pieces.length ? pieces[pieces.length - 1].tail : [] };
    // A piece whose first 30 s tie it to the previous one with no evidence (while the previous piece did have words there) is an odd answer from
    // ElevenLabs, which is not fully repeatable: ask once more if there is time, and keep the better of the two.
    let best: { got: { words: Word[]; language: string | null }; stitched: ReturnType<typeof stitchPiece> } | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let got: { words: Word[]; language: string | null };
      try {
        got = await source.transcribe(source.wav(piece), piece);
      } catch (error) {
        if (best) break; // the first answer is usable; do not fail the call over the second try
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { checkpoint: checkpoint() }); // finished pieces survive the failure
      }
      const attempted = stitchPiece(piece, got.words, carry);
      if (!best || attempted.link.confidence > best.stitched.link.confidence) best = { got, stitched: attempted };
      const evidenceExpected = piece.index > 0 && carry.tail.length > 0;
      if (!evidenceExpected || best.stitched.link.confidence >= WEAK_LINK_CONFIDENCE || deadline - now() < PIECE_START_BUDGET_MS) break;
    }
    const { got, stitched } = best!;
    let texts = stitched.lines.map((line) => line[1]);
    try {
      const converted = await source.convert(texts);
      if (converted.length === texts.length) texts = converted;
    } catch { /* keep the original text: a Hindi line is better than losing the piece */ }
    labels = stitched.carry.labels;
    pieces.push({ index: piece.index, lines: stitched.lines.map(([speaker], position) => [speaker, texts[position]] as Line), tail: stitched.carry.tail, link: stitched.link, language: got.language });
  }

  const text = assembleTranscript(pieces.map((piece) => piece.lines));
  if (!text.trim()) throw new Error("ElevenLabs transcription returned an empty transcript");
  return { done: true, text, language: mostCommon(pieces.map((piece) => piece.language)), links: pieces.map((piece) => piece.link) };
}
