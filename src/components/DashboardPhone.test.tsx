import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardPhone } from "./DashboardPhone";
import { IncomingCallOverlay } from "./IncomingCallOverlay";

const { phone } = vi.hoisted(() => ({ phone: { state: "registered", message: "Ready for calls", mediaMessage: "", callPhase: "idle", remoteName: "+919000000000", incoming: null as object | null, destination: "+919000000000", setDestination: vi.fn(), dial: vi.fn(), answer: vi.fn(), reject: vi.fn(), hangup: vi.fn(), reconnect: vi.fn() } }));
vi.mock("../context/WebCallContext", () => ({ useWebCall: () => phone, useDialDestination: () => phone }));

function markup(state: string) { phone.state = state; phone.incoming = null; phone.mediaMessage = ""; return renderToStaticMarkup(<DashboardPhone />); }

describe("calling desk visual states", () => {
  it("renders the familiar keypad, label and ready indicator", () => {
    const html = markup("registered");
    expect(html).toContain("Ready"); expect(html).toContain("Customer number"); expect(html).toContain("ABC"); expect(html).toContain('aria-label="Dial 5"');
    expect(phone.dial).not.toHaveBeenCalled();
  });
  it("distinguishes dialing, confirmed ringing and carrier progress", () => {
    expect(markup("dialing")).toContain("Dialing");
    expect(markup("ringing")).toContain("Customer phone ringing");
    expect(markup("progress")).toContain("Carrier connecting");
    expect(markup("progress")).toContain("Cancel");
  });
  it("retains live call end controls and packet warnings", () => {
    phone.state = "in-call"; phone.mediaMessage = "Audio packets are not flowing";
    const html = renderToStaticMarkup(<DashboardPhone />);
    expect(html).toContain("End call"); expect(html).toContain('role="alert"'); expect(html).toContain(phone.mediaMessage);
  });
  it("leaves incoming calls to the full-screen overlay", () => {
    phone.state = "incoming"; phone.incoming = {};
    expect(renderToStaticMarkup(<DashboardPhone />)).not.toContain("Answer");
    expect(renderToStaticMarkup(<IncomingCallOverlay caller="+919000000000" onAnswer={phone.answer} onDecline={phone.reject} />)).toContain("Answer call");
  });
  it("does not portray offline calling as ready", () => {
    const html = markup("offline");
    expect(html).toContain("Offline"); expect(html).toContain("Turn on Web pickup"); expect(html).toContain("disabled");
  });
});
