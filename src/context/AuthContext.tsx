import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { User } from "../types";
import {
  changePassword as changeSupabasePassword,
  peekStoredUser,
  restoreSession,
  signInWithPassword,
  signOut,
  startSessionKeeper,
} from "../lib/auth";
import { stopBackgroundSync } from "../lib/mobileBackground";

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

  useEffect(() => {
    let cancelled = false;
    void restoreSession()
      .then((result) => {
        // Keep the same object when nothing changed, so nothing re-renders or re-runs for no reason.
        if (!cancelled) setUser((current) => (current && result?.user && current.id === result.user.id && current.role === result.user.role && current.email === result.user.email ? current : result?.user ?? null));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = async (email: string, password: string) => {
    const result = await signInWithPassword(email, password);
    setUser(result.user);
    return result.user;
  };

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
