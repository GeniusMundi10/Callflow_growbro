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
  peekSession,
  restoreSession,
  signInWithPassword,
  signOut,
} from "../lib/auth";

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  changePassword: (password: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Paint from the cached user at once; `loading` stays true until the network check confirms (or revokes) it.
  const [user, setUser] = useState<User | null>(peekSession);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void restoreSession()
      .then((result) => {
        if (!cancelled) setUser(result?.user ?? null);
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

  const logout = async () => {
    setUser(null);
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
