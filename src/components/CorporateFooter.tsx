import eltLogo from "../assets/elt-corporate-logo.png";

const ELT_URL = "https://eltcorporate.com/in/";

export function CorporateFooter({ className = "" }: { className?: string }) {
  return (
    <footer className={`flex flex-col items-center justify-center gap-2 text-center ${className}`}>
      <a
        href={ELT_URL}
        target="_blank"
        rel="noreferrer"
        className="inline-flex rounded-lg transition-opacity hover:opacity-80 focus:outline-none focus:ring-2 focus:ring-cobalt/30"
        aria-label="ELT Corporate"
      >
        <img
          src={eltLogo}
          alt="ELT Corporate — Consistently Dynamic"
          className="h-10 w-auto object-contain"
        />
      </a>
      <p className="text-[11px] text-slate-400">
        © 2026 ELT Corporate. All rights reserved.
      </p>
    </footer>
  );
}

export { ELT_URL };
