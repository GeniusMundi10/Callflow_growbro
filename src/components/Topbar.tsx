import { LogOut } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useData } from "../context/DataContext";
import { Avatar, PresenceDot } from "./ui";

export function Topbar({ title }: { title: string }) {
  const { user, logout } = useAuth();
  const { setAgentPresence } = useData();
  if (!user) return null;

  const isAgent = user.role === "sales_agent";

  return (
    <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 md:px-7">
      <div>
        <h1 className="text-base font-semibold tracking-tight text-ink">{title}</h1>
      </div>

      <div className="flex items-center gap-4">
        {isAgent && (
          <button
            onClick={() =>
              setAgentPresence(
                user.id,
                user.presence === "available" ? "offline" : "available"
              )
            }
            className="hidden items-center gap-2 rounded-full border border-slate-200 px-3 py-1.5 sm:flex"
          >
            <PresenceDot presence={user.presence} />
          </button>
        )}

        <div className="flex items-center gap-2.5">
          <Avatar name={user.name} color={user.avatarColor} size={32} />
          <div className="hidden text-left sm:block">
            <p className="text-sm font-medium leading-tight text-ink">
              {user.name}
            </p>
            <p className="text-xs capitalize leading-tight text-slate-400">
              {user.role.replace("_", " ")}
            </p>
          </div>
        </div>

        <button
          onClick={logout}
          className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          aria-label="Log out"
          title="Log out"
        >
          <LogOut size={17} />
        </button>
      </div>
    </header>
  );
}
