import { useState, type FormEvent, type ReactNode } from "react";
import { Check, FloppyDisk, Key, Moon, SignOut, Sun } from "@phosphor-icons/react";
import { useAppearance } from "../context/AppearanceContext";
import { useAuth } from "../context/AuthContext";
import { Modal } from "./Modal";
import { AppearanceToggle } from "./AppearanceToggle";
import { Button, IconButton } from "../ledger/ui";

/** Theme toggle, change-password and sign-out. Shared by the desktop sidebar and the mobile header. */
export function AccountActions({ menuAvatar, up }: { menuAvatar?: ReactNode; up?: boolean }) {
  const { appearance, toggleAppearance } = useAppearance();
  const [menu, setMenu] = useState(false);
  const { user, logout, changePassword } = useAuth();
  const [open, setOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!user) return null;

  const close = () => {
    if (saving) return;
    setOpen(false);
    setNewPassword("");
    setConfirmPassword("");
    setMessage(null);
    setError(null);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage(null);
    setError(null);
    if (newPassword.length < 8) return setError("Use at least 8 characters.");
    if (newPassword !== confirmPassword) return setError("The passwords do not match.");
    setSaving(true);
    try {
      await changePassword(newPassword);
      setMessage("Password changed successfully.");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to change password.");
    } finally {
      setSaving(false);
    }
  };

  const field = "mt-1.5 w-full rounded-[9px] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--ink)] outline-none focus:border-[var(--ink)]";
  return <>
    {menuAvatar ? <div style={{ position: "relative" }}>
      <button type="button" aria-label="Account menu" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)} style={{ border: 0, background: "transparent", padding: 0, cursor: "pointer", display: "grid", width: up ? "100%" : undefined, textAlign: "left", font: "inherit", color: "inherit" }}>{menuAvatar}</button>
      {menu && <>
        <div onClick={() => setMenu(false)} style={{ position: "fixed", inset: 0, zIndex: 50 }} />
        <div role="menu" style={{ position: "absolute", ...(up ? { left: 0, bottom: "calc(100% + 8px)" } : { right: 0, top: "calc(100% + 8px)" }), zIndex: 51, minWidth: 210, padding: 6, background: "var(--surface)", border: "1px solid var(--hairline)", borderRadius: 12, boxShadow: "var(--shadow-modal)", display: "flex", flexDirection: "column" }}>
          {[
            { label: appearance === "dark" ? "Light mode" : "Dark mode", icon: appearance === "dark" ? <Sun size={16} /> : <Moon size={16} />, run: toggleAppearance },
            { label: "Change password", icon: <Key size={16} />, run: () => setOpen(true) },
            { label: "Log out", icon: <SignOut size={16} />, run: () => void logout() },
          ].map((item) => <button key={item.label} type="button" role="menuitem" onClick={() => { setMenu(false); item.run(); }} style={{ font: "inherit", fontSize: 14, color: "var(--ink)", display: "flex", alignItems: "center", gap: 11, padding: "10px 12px", border: 0, background: "transparent", borderRadius: 8, cursor: "pointer", textAlign: "left" }}>{item.icon}{item.label}</button>)}
        </div>
      </>}
    </div> : <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <AppearanceToggle />
      <IconButton label="Change password" onClick={() => setOpen(true)}><Key size={16} /></IconButton>
      <IconButton label="Log out" onClick={() => void logout()}><SignOut size={16} /></IconButton>
    </div>}
    <Modal open={open} onClose={close} title="Change password">
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <p className="text-sm leading-5 text-secondary">Choose a new password for <span className="font-medium text-primary">{user.email}</span>.</p>
        <label className="block text-sm font-medium text-secondary">New password<input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={field} placeholder="At least 8 characters" /></label>
        <label className="block text-sm font-medium text-secondary">Confirm new password<input type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className={field} placeholder="Repeat the password" /></label>
        {error && <p role="alert" className="rounded-lg px-3 py-2 text-sm" style={{ background: "var(--danger-bg)", color: "var(--l-danger)" }}>{error}</p>}
        {message && <p className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm" style={{ background: "var(--success-bg)", color: "var(--success-text)" }}><Check size={15} />{message}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={close} disabled={saving}>Cancel</Button>
          <Button type="submit" disabled={saving}><FloppyDisk size={15} />{saving ? "Saving…" : "Save password"}</Button>
        </div>
      </form>
    </Modal>
  </>;
}
