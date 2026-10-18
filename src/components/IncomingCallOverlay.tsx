import { Phone, PhoneIncoming, PhoneX } from "@phosphor-icons/react";
import { Button } from "../ledger/ui";
import { groupPhone } from "../ledger/format";

/** Incoming browser call modal. Sizes (desktop / mobile) are the .lg-incoming variables in ledger.css. Answer/Decline call the softphone handlers. */
export function IncomingCallOverlay({ caller, onAnswer, onDecline }: { caller: string; onAnswer: () => void; onDecline: () => void }) {
  return <div className="lg-scrim" role="alertdialog" aria-live="assertive" aria-label="Incoming browser call">
    <div className="lg-incoming">
      <div className="lg-inc-top">
        <span className="lg-inc-r1">
          <span className="lg-ring" /><span className="lg-ring" style={{ animationDelay: "1.2s" }} />
          <span className="lg-inc-r2"><span className="lg-inc-r3"><PhoneIncoming className="lg-shake" style={{ fontSize: "var(--ic)" }} size="1em" weight="fill" /></span></span>
        </span>
        <span className="lg-inc-label"><span className="lg-blink" />INCOMING BROWSER CALL</span>
        <span className="lg-inc-num">{caller ? groupPhone(caller) : "Incoming caller"}</span>
        <span className="lg-inc-copy">Your browser phone is ringing. Answer to speak or decline the call.</span>
      </div>
      <div className="lg-inc-actions">
        <Button variant="danger-soft" size={58} onClick={onDecline} style={{ border: "1px solid var(--danger-border)", gap: 10 }}><PhoneX size={20} />Decline</Button>
        <Button variant="answer" size={58} onClick={onAnswer} style={{ gap: 10 }}><Phone size={20} />Answer call</Button>
      </div>
    </div>
  </div>;
}
