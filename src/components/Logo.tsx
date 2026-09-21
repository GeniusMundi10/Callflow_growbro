import eltLogo from "../assets/elt-corporate-logo.png";

export function Logo() {
  return (
    <span className="inline-flex items-center gap-2.5">
      <img src={eltLogo} alt="ELT Corporate" className="h-9 w-auto object-contain" />
      <span className="text-base font-semibold tracking-tight text-ink">CallingFlow</span>
    </span>
  );
}
