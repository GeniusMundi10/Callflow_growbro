import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { User } from "../types";
import {
  CONFIG_ERROR,
  accessNotice,
  changePassword as changeSupabasePassword,
  peekStoredUser,
  restoreSession,
  signInWithPassword,
  signOut,
  startSessionKeeper,
  subscribeUser,
  watchOtherTabs,
} from "../lib/auth";
import { stopBackgroundSync } from "../lib/mobileBackground";
import { Banner } from "../ledger/ui";

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  changePassword: (password: string) => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Open straight into the app as the saved user; the server check below runs in the background.
  const [user, setUser] = useState<User | null>(() => peekStoredUser());
  const [loading, setLoading] = useState(() => peekStoredUser() === null);

  // Sign-in, restore, refresh and sign-out all change the saved person, so it is the one thing to follow.
  // Keep the same object when nothing changed, so nothing re-renders or re-runs for no reason.
  useEffect(() => {
    const sync = () => {
      const next = peekStoredUser();
      setUser((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
      // Ended by the server, not by the person: this phone must stop uploading too.
      if (!next && accessNotice()) void stopBackgroundSync().catch(() => undefined);
    };
    const stopListening = subscribeUser(sync);
    // A reload drops everything the previous person's screens hold in memory.
    const stopWatching = watchOtherTabs(() => window.location.reload());
    void restoreSession().then(sync).finally(() => setLoading(false));
    return () => { stopListening(); stopWatching(); };
  }, []);

  const login = async (email: string, password: string) => (await signInWithPassword(email, password)).user;

  // Keep the login fresh while the app is open or resumed, so a session is never lost just because it sat idle.
  useEffect(() => (user ? startSessionKeeper() : undefined), [user]);

  const logout = async () => {
    setUser(null);
    await stopBackgroundSync().catch(() => undefined); // this phone must stop uploading as the previous agent
    await signOut();
  };

  const changePassword = async (password: string) => {
    await changeSupabasePassword(password);
  };

  if (CONFIG_ERROR) return <main className="lg-solo"><Banner tone="danger">{CONFIG_ERROR}</Banner></main>;

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, changePassword }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
