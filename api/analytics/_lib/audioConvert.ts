import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ffmpegStatic from "ffmpeg-static";

const run = promisify(execFile);
const ffmpegPath = ffmpegStatic as unknown as string | null; // the package's types describe the module, at runtime it is the binary path

/** Decodes any audio (m4a/aac/mp3/ogg...) to 16 kHz mono PCM WAV so the WAV chunker can split it. ~10 s for a 26 min call. */
export async function toWav16k(bytes: Uint8Array, filename: string): Promise<Uint8Array> {
  if (!ffmpegPath) throw new Error("ffmpeg binary is not available on this platform");
  const dir = await mkdtemp(join(tmpdir(), "cf-audio-"));
  try {
    const input = join(dir, `in${filename.match(/\.[a-z0-9]{1,5}$/i)?.[0] ?? ".bin"}`);
    const output = join(dir, "out.wav");
    await writeFile(input, bytes);
    await run(ffmpegPath, ["-v", "error", "-y", "-i", input, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", output], { timeout: 60_000, maxBuffer: 1 << 20 });
    return new Uint8Array(await readFile(output));
  } catch (error) {
    throw new Error(`Audio conversion failed: ${error instanceof Error ? error.message.split("\n")[0].slice(0, 200) : "unknown error"}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
