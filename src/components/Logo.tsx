import eltLogo from "../assets/elt-corporate-logo.png";

export function Logo() {
  return <span className="inline-flex min-w-0 items-center gap-3">
    <span className="brand-logo-frame shrink-0"><img src={eltLogo} alt="ELT Corporate" className="h-8 w-auto object-contain" /></span>
    <span><span className="block text-[15px] font-semibold tracking-tight text-primary">CallingFlow</span><span className="mt-0.5 block text-[10px] font-medium tracking-wide text-muted">ELT CORPORATE</span></span>
  </span>;
}
