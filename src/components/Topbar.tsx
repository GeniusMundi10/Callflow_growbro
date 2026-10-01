import { useState, type FormEvent } from "react";
import { Check, KeyRound, LogOut, Save } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useData } from "../context/DataContext";
import { Avatar, PresenceDot } from "./ui";
import { Modal } from "./Modal";

export function Topbar({ title }: { title: string }) {
  const { user, logout, changePassword } = useAuth();
  const { setAgentPresence } = useData();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!user) return null;

  const isAgent = user.role === "sales_agent";
  const closePassword = () => {
    if (saving) return;
    setPasswordOpen(false);
    setNewPassword("");
    setConfirmPassword("");
    setMessage(null);
    setError(null);
  };

  const submitPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage(null);
    setError(null);
    if (newPassword.length < 8) {
      setError("Use at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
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

  return (
    <>
      <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 md:px-7">
        <div><h1 className="text-base font-semibold tracking-tight text-ink">{title}</h1></div>
        <div className="flex items-center gap-2.5 sm:gap-4">
          {isAgent && <button onClick={() => setAgentPresence(user.id, user.presence === "available" ? "offline" : "available")} className="hidden items-center gap-2 rounded-full border border-slate-200 px-3 py-1.5 sm:flex"><PresenceDot presence={user.presence} /></button>}
          <div className="flex items-center gap-2.5"><Avatar name={user.name} color={user.avatarColor} size={32} /><div className="hidden text-left sm:block"><p className="text-sm font-medium leading-tight text-ink">{user.name}</p><p className="text-xs capitalize leading-tight text-slate-400">{user.email}</p></div></div>
          <button onClick={() => setPasswordOpen(true)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Change password" title="Change password"><KeyRound size={17} /></button>
          <button onClick={() => void logout()} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Log out" title="Log out"><LogOut size={17} /></button>
        </div>
      </header>

      <Modal open={passwordOpen} onClose={closePassword} title="Change password">
        <form onSubmit={(event) => void submitPassword(event)} className="space-y-4">
          <p className="text-sm leading-5 text-slate-500">Choose a new password for <span className="font-medium text-slate-700">{user.email}</span>.</p>
          <label className="block text-sm font-medium text-slate-600">New password<input type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-cobalt focus:ring-2 focus:ring-cobalt/10" placeholder="At least 8 characters" /></label>
          <label className="block text-sm font-medium text-slate-600">Confirm new password<input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-cobalt focus:ring-2 focus:ring-cobalt/10" placeholder="Repeat the password" /></label>
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          {message && <p className="flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700"><Check size={15} />{message}</p>}
          <div className="flex justify-end gap-2 pt-1"><button type="button" onClick={closePassword} disabled={saving} className="rounded-lg border border-slate-200 px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button><button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-cobalt px-3.5 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"><Save size={15} />{saving ? "Saving…" : "Save password"}</button></div>
        </form>
      </Modal>
    </>
  );
}
