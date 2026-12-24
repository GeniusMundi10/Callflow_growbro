import { PoweredBy } from "./AppearanceToggle";

export function CorporateFooter({ className = "" }: { className?: string }) {
  return <footer className={`corporate-footer ${className}`}><PoweredBy /></footer>;
}
