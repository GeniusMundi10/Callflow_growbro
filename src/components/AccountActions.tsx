import { useState, type FormEvent, type ReactNode } from "react";
import { Check, FloppyDisk, Key, Moon, SignOut, Sun, Trash } from "@phosphor-icons/react";
import { useAppearance } from "../context/AppearanceContext";
import { useAuth } from "../context/AuthContext";
import { Modal } from "./Modal";
import { AppearanceToggle } from "./AppearanceToggle";
import { Button, IconButton } from "../ledger/ui";
import { apiUrl } from "../lib/apiUrl";
import { currentAccessToken } from "../lib/auth";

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
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  if (!user) return null;
  // Anyone in a company except its owner, who would leave it with nobody. GrowBro staff have no company role.
  const canDelete = user.workspace ? !!user.workspace.role && user.workspace.role !== "owner" : user.role === "sales_agent";
  const business = user.workspace?.company?.name ?? "your company";

  const closeDelete = () => {
    if (deleting) return;
    setDeleteOpen(false);
    setDeleteText("");
    setDeleteError(null);
  };

  const deleteAccount = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      const response = await fetch(apiUrl("/api/account/delete"), { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${currentAccessToken() ?? ""}` }, body: JSON.stringify({ confirm: "DELETE" }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "Unable to delete the account.");
      await logout();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Unable to delete the account.");
    } finally {
      setDeleting(false);
    }
  };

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
            ...(canDelete ? [{ label: "Delete account", icon: <Trash size={16} />, run: () => setDeleteOpen(true) }] : []),
            { label: "Log out", icon: <SignOut size={16} />, run: () => void logout() },
          ].map((item) => <button key={item.label} type="button" role="menuitem" onClick={() => { setMenu(false); item.run(); }} style={{ font: "inherit", fontSize: 14, color: "var(--ink)", display: "flex", alignItems: "center", gap: 11, padding: "10px 12px", border: 0, background: "transparent", borderRadius: 8, cursor: "pointer", textAlign: "left" }}>{item.icon}{item.label}</button>)}
        </div>
      </>}
    </div> : <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <AppearanceToggle />
      <IconButton label="Change password" onClick={() => setOpen(true)}><Key size={16} /></IconButton>
      {canDelete && <IconButton label="Delete account" danger onClick={() => setDeleteOpen(true)}><Trash size={16} /></IconButton>}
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
    <Modal open={deleteOpen} onClose={closeDelete} title="Delete account">
      <div className="space-y-4">
        <p className="text-sm leading-5 text-secondary">This deletes your sign-in for <span className="font-medium text-primary">{user.email}</span> and stops background call sync on your phones. Your call records and recordings stay with {business} as business records. <a href="/account-deletion.html" target="_blank" rel="noreferrer" className="underline">Details</a></p>
        <label className="block text-sm font-medium text-secondary">Type DELETE to confirm<input value={deleteText} onChange={(e) => setDeleteText(e.target.value)} autoComplete="off" className={field} /></label>
        {deleteError && <p role="alert" className="rounded-lg px-3 py-2 text-sm" style={{ background: "var(--danger-bg)", color: "var(--l-danger)" }}>{deleteError}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={closeDelete} disabled={deleting}>Cancel</Button>
          <Button variant="danger-soft" onClick={() => void deleteAccount()} disabled={deleting || deleteText !== "DELETE"}><Trash size={15} />{deleting ? "Deleting…" : "Delete account"}</Button>
        </div>
      </div>
    </Modal>
  </>;
}
