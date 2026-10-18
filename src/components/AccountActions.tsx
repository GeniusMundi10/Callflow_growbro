import { useState, type FormEvent } from "react";
import { Check, FloppyDisk, Key, SignOut } from "@phosphor-icons/react";
import { useAuth } from "../context/AuthContext";
import { Modal } from "./Modal";
import { AppearanceToggle } from "./AppearanceToggle";
import { Button, IconButton } from "../ledger/ui";

/** Theme toggle, change-password and sign-out. Shared by the desktop sidebar and the mobile header. */
export function AccountActions() {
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
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <AppearanceToggle />
      <IconButton label="Change password" onClick={() => setOpen(true)}><Key size={16} /></IconButton>
      <IconButton label="Log out" onClick={() => void logout()}><SignOut size={16} /></IconButton>
    </div>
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
