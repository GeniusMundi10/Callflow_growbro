export type CallPhase = "idle" | "dialing" | "ringing" | "progress" | "connected" | "ended" | "busy" | "unavailable" | "declined" | "no-answer" | "cancelled" | "failed";

export function sipProgress(status: number) {
  if (status === 180) return { phase: "ringing" as const, message: "Customer phone is ringing…" };
  if (status === 183) return { phase: "progress" as const, message: "Carrier is connecting the call…" };
  return { phase: "dialing" as const, message: "Dialing customer…" };
}

export function sipFailure(status: number, reason?: string | null, cancelled = false) {
  const cause = reason?.match(/Q\.850\s*;\s*cause\s*=\s*(\d+)/i)?.[1];
  if (cancelled) return { phase: "cancelled" as const, message: "Call cancelled." };
  if (status === 486 || status === 600 || cause === "17") return { phase: "busy" as const, message: "Customer is busy. Try again later." };
  if (status === 603 || cause === "21") return { phase: "declined" as const, message: "Call declined." };
  if ([408, 487].includes(status) || ["18", "19"].includes(cause ?? "")) return { phase: "no-answer" as const, message: "Call was not answered." };
  if ([404, 410, 480, 484, 502, 503, 504, 604].includes(status) || ["1", "3", "20", "27", "34", "38", "41", "42", "47"].includes(cause ?? "")) return { phase: "unavailable" as const, message: "Number or network unavailable. Check the number and try again." };
  if ([401, 403, 407].includes(status)) return { phase: "failed" as const, message: "Calling permission was rejected. Contact the administrator." };
  return { phase: "failed" as const, message: "Call could not connect. Please try again." };
}

export interface MediaSnapshot {
  sent: number;
  received: number;
  localCandidateType: string | null;
  remoteCandidateType: string | null;
}

// No IP addresses, phone numbers, SDP, or credentials leave this helper.
export function summarizeMediaStats(report: RTCStatsReport): MediaSnapshot {
  let sent = 0;
  let received = 0;
  let pairId: string | undefined;
  report.forEach((stat) => {
    if (stat.type === "outbound-rtp" && (stat.kind ?? stat.mediaType) === "audio") sent += stat.packetsSent ?? 0;
    if (stat.type === "inbound-rtp" && (stat.kind ?? stat.mediaType) === "audio") received += stat.packetsReceived ?? 0;
    if (stat.type === "transport" && stat.selectedCandidatePairId) pairId = stat.selectedCandidatePairId;
  });
  const pair = pairId ? report.get(pairId) : undefined;
  const local = pair?.localCandidateId ? report.get(pair.localCandidateId) : undefined;
  const remote = pair?.remoteCandidateId ? report.get(pair.remoteCandidateId) : undefined;
  return { sent, received, localCandidateType: local?.candidateType ?? null, remoteCandidateType: remote?.candidateType ?? null };
}

export function mediaWarning(snapshot: MediaSnapshot, previous: MediaSnapshot | null, elapsedMs: number, connectionState: string) {
  if (connectionState === "failed") return "Audio connection failed. End the call and retry on a different network.";
  if (elapsedMs < 10000 || !previous) return null;
  if (snapshot.sent === previous.sent && snapshot.received === previous.received) return "Call answered, but audio packets are not flowing. Check the office network or try a hotspot.";
  if (snapshot.sent === previous.sent) return "Microphone audio is not reaching the server. Check microphone access and your network.";
  if (snapshot.received === previous.received) return "No incoming audio packets. Check your network or retry the call.";
  return null;
}

// Progress tones acknowledge the outbound attempt, not proof the handset is ringing.
export function outboundTone(phase: string, carrierAudioActive = false) {
  if (carrierAudioActive) return null;
  if (phase === "dialing") return { duration: 0.18, interval: 1500, volume: 0.12 };
  if (phase === "ringing" || phase === "progress") return { duration: 1, interval: 4000, volume: 0.24 };
  return null;
}
