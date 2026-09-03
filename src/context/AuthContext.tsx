import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { User } from "../types";
import { useData } from "./DataContext";

interface AuthContextValue {
  user: User | null;
  login: (userId: string) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const STORAGE_KEY = "calldesk.session";

export function AuthProvider({ children }: { children: ReactNode }) {
  const { users } = useData();
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    const savedId = localStorage.getItem(STORAGE_KEY);
    if (savedId && users.some((candidate) => candidate.id === savedId)) {
      setUserId(savedId);
    }
  }, [users]);

  const user: User | null = userId
    ? users.find((candidate) => candidate.id === userId) ?? null
    : null;

  useEffect(() => {
    if (userId && !user) {
      setUserId(null);
      localStorage.removeItem(STORAGE_KEY);
    }
  }, [user, userId]);

  const login = (id: string) => {
    const found = users.find((candidate) => candidate.id === id);
    if (found && found.status === "active") {
      setUserId(found.id);
      localStorage.setItem(STORAGE_KEY, found.id);
    }
  };

  const logout = () => {
    setUserId(null);
    localStorage.removeItem(STORAGE_KEY);
  };

  return (
    <AuthContext.Provider value={{ user, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
