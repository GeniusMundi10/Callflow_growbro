import { useEffect, useRef, useState } from "react";
import { DownloadSimple, Pause, Play } from "@phosphor-icons/react";

const BARS = Array.from({ length: 90 }, (_, j) => 6 + Math.round(Math.abs(Math.sin(j * 1.7) * Math.cos(j * 0.31)) * 20));
export const SPEEDS = [1, 1.5, 1.75, 2];
export const nextSpeed = (speed: number) => SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];

/** Playback state lives with the row so the mobile speed circle outside the player can read and drive it. */
export function usePlayerState() {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  return { playing, setPlaying, speed, setSpeed };
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Bar heights (4 to 22px) from the loudest sample in each of `count` slices of the decoded audio. */
export function peaksFrom(samples: Float32Array, count = 64) {
  const size = Math.max(1, Math.floor(samples.length / count));
  const raw = Array.from({ length: count }, (_, i) => {
    let max = 0;
    for (let j = i * size; j < Math.min(samples.length, (i + 1) * size); j++) max = Math.max(max, Math.abs(samples[j]));
    return max;
  });
  const top = Math.max(...raw) || 1;
  return raw.map((value) => 4 + Math.round((value / top) * 18));
}

/**
 * Downloads the recording once: the blob feeds both the audio element and the waveform peaks.
 * ponytail: decodes the whole file in memory; fine for call-length WAVs, store peaks server-side if files grow.
 */
function useRecordingBlob(url: string, enabled: boolean) {
  const [state, setState] = useState<{ src: string; peaks: number[] } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let src = "";
    let cancelled = false;
    void fetch(url).then((r) => r.arrayBuffer()).then(async (buffer) => {
      src = URL.createObjectURL(new Blob([buffer]));
      const context = new AudioContext();
      const decoded = await context.decodeAudioData(buffer.slice(0)).finally(() => void context.close());
      if (!cancelled) setState({ src, peaks: peaksFrom(decoded.getChannelData(0)) });
    }).catch(() => { if (!cancelled) setState({ src: src || url, peaks: [] }); });
    return () => { cancelled = true; if (src) URL.revokeObjectURL(src); };
  }, [url, enabled]);
  return state;
}

/** Recording player: waveform bars show progress and seek on click. `compact` is the mobile layout (play button, bars, duration). */
export function CallPlayer({ url, fallbackSeconds, autoPlay, compact, card, filename, state }: { state: ReturnType<typeof usePlayerState>; url: string; fallbackSeconds: number; autoPlay?: boolean; compact?: boolean; card?: boolean; filename?: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(fallbackSeconds);
  const { playing, setPlaying, speed, setSpeed } = state;
  const blob = useRecordingBlob(url, !!card);
  // Card layout waits for real peaks; until then the bars sit flat rather than showing a made-up shape.
  const bars = card ? (blob?.peaks.length ? blob.peaks : Array.from({ length: 64 }, () => 4)) : BARS;
  const progress = length > 0 ? time / length : 0;
  const filled = Math.round(progress * bars.length);

  useEffect(() => { if (audio.current) audio.current.playbackRate = speed; }, [speed]);
  useEffect(() => () => setPlaying(false), [setPlaying]); // the audio element goes with the player
  const toggle = () => { const a = audio.current; if (!a) return; if (a.paused) void a.play().catch(() => undefined); else a.pause(); };
  const seek = (event: React.MouseEvent<HTMLDivElement>) => {
    const a = audio.current;
    if (!a || !length) return;
    const box = event.currentTarget.getBoundingClientRect();
    a.currentTime = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * length;
  };

  const wave = <div className="cl-wave" role="slider" aria-label="Seek recording" aria-valuemin={0} aria-valuemax={Math.round(length)} aria-valuenow={Math.round(time)} tabIndex={0} onClick={seek}
    onKeyDown={(e) => { const a = audio.current; if (!a) return; if (e.key === "ArrowRight") a.currentTime += 5; if (e.key === "ArrowLeft") a.currentTime -= 5; }}>
    {bars.map((h, i) => <span key={i} style={{ height: h, background: i < filled ? "var(--accent)" : "var(--wave)" }} />)}
  </div>;
  const mono = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--l-muted)" };

  if (card) return <>
    {blob && <audio ref={audio} src={blob.src} autoPlay={autoPlay} className="hidden"
      onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
      onLoadedMetadata={(e) => { e.currentTarget.playbackRate = speed; if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration); }}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />}
    <div className="lj-player">
      <button type="button" className="lj-play" disabled={!blob} aria-label={playing ? "Pause recording" : blob ? "Play recording" : "Loading recording"} onClick={toggle}>{playing ? <Pause size={14} weight="fill" /> : <Play size={14} weight="fill" />}</button>
      {wave}
      <span style={mono}>{clock(playing || time > 0 ? time : length)}</span>
      <button type="button" className="lj-speed" aria-label={`${speed}× playback speed`} onClick={() => setSpeed(nextSpeed(speed))}>{speed}×</button>
      <a className="lj-dl" href={url} download={filename ?? "recording.wav"} aria-label="Download recording"><DownloadSimple size={17} /></a>
    </div>
  </>;
  const playBtn = <button type="button" className="cl-mbtn" aria-label={playing ? "Pause recording" : "Play recording"} onClick={toggle}>{playing ? <Pause size={12} weight="fill" /> : <Play size={12} weight="fill" />}</button>;

  return <>
    <audio ref={audio} src={url} preload="metadata" autoPlay={autoPlay} className="hidden"
      onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
      onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration); }}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
    {compact ? <div className="cl-mplayer">{playBtn}{wave}<span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--l-muted)" }}>{clock(playing || time > 0 ? time : length)}</span></div>
      : <div className="cl-playrow">
        <span style={{ display: "flex", justifyContent: "flex-end" }}>{playBtn}</span>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--l-muted)" }}>{clock(time)}</span>{wave}<span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--l-muted)" }}>{clock(length)}</span>
        </div>
        <div style={{ display: "flex", gap: 6, justifyContent: "flex-end", fontSize: 12.5 }}>
          <button type="button" className="cl-chip" style={{ fontFamily: "var(--font-mono)" }} aria-label="Playback speed" onClick={() => setSpeed(nextSpeed(speed))}>{speed}×</button>
          <a className="cl-chip" href={url} download={filename ?? "recording.wav"} aria-label="Download recording"><DownloadSimple size={14} /></a>
        </div>
      </div>}
  </>;
}
