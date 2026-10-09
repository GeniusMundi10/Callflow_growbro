import { describe, expect, it } from "vitest";
import { mediaWarning, sipFailure, sipProgress, summarizeMediaStats } from "./callProgress";

describe("call feedback", () => {
  it("distinguishes actual ringing from carrier progress", () => { expect(sipProgress(180).phase).toBe("ringing"); expect(sipProgress(183).phase).toBe("progress"); expect(sipProgress(100).phase).toBe("dialing"); });
  it("interprets SIP and Q850 outcomes without inventing switched-off status", () => { expect(sipFailure(486).phase).toBe("busy"); expect(sipFailure(503, "Q.850;cause=17").phase).toBe("busy"); expect(sipFailure(603).phase).toBe("declined"); expect(sipFailure(480).phase).toBe("unavailable"); expect(sipFailure(408).phase).toBe("no-answer"); expect(sipFailure(487, null, true).phase).toBe("cancelled"); });
  it("reports packets and candidate types, never candidate addresses", () => {
    const stats = new Map([['tx', { type: 'outbound-rtp', kind: 'audio', packetsSent: 50 }], ['rx', { type: 'inbound-rtp', kind: 'audio', packetsReceived: 60 }], ['transport', { type: 'transport', selectedCandidatePairId: 'pair' }], ['pair', { type: 'candidate-pair', localCandidateId: 'local', remoteCandidateId: 'remote' }], ['local', { candidateType: 'relay', address: 'private' }], ['remote', { candidateType: 'host', address: 'private' }]]) as unknown as RTCStatsReport;
    expect(summarizeMediaStats(stats)).toEqual({ sent: 50, received: 60, localCandidateType: 'relay', remoteCandidateType: 'host' });
  });
  it("warns only after a grace period and a stalled media interval", () => {
    const snapshot = { sent: 20, received: 30, localCandidateType: 'relay', remoteCandidateType: 'host' };
    expect(mediaWarning(snapshot, snapshot, 4000, 'connected')).toBeNull();
    expect(mediaWarning(snapshot, snapshot, 12000, 'connected')).toContain('not flowing');
    expect(mediaWarning({ ...snapshot, sent: 40, received: 60 }, snapshot, 12000, 'connected')).toBeNull();
  });
});
