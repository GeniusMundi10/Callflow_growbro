import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { CheckCircle2, Info, PhoneMissed, X } from "lucide-react";
import type { ToastMessage } from "../types";

interface ToastContextValue {
  toasts: ToastMessage[];
  push: (t: Omit<ToastMessage, "id">) => void;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (t: Omit<ToastMessage, "id">) => {
      const id = Math.random().toString(36).slice(2, 9);
      setToasts((prev) => [...prev, { ...t, id }].slice(-4));
      window.setTimeout(() => dismiss(id), 5000);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ toasts, push, dismiss }}>
      {children}
      <div className="fixed bottom-5 right-5 z-[100] flex w-80 flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="flex items-start gap-3 rounded-xl border border-navy-700/10 bg-white p-3.5 shadow-lg shadow-navy-900/10 animate-in"
          >
            <span
              className={`mt-0.5 shrink-0 rounded-full p-1.5 ${
                t.variant === "success"
                  ? "bg-accent/15 text-accent-dark"
                  : t.variant === "warning"
                  ? "bg-amber-100 text-amber-600"
                  : t.variant === "error"
                  ? "bg-red-100 text-red-600"
                  : "bg-cobalt/10 text-cobalt"
              }`}
            >
              {t.variant === "success" ? (
                <CheckCircle2 size={16} />
              ) : t.variant === "warning" ? (
                <PhoneMissed size={16} />
              ) : (
                <Info size={16} />
              )}
            </span>
            <div className="flex-1">
              <p className="text-sm font-medium text-ink">{t.title}</p>
              {t.description && (
                <p className="mt-0.5 text-xs text-slate-500">
                  {t.description}
                </p>
              )}
            </div>
            <button
              onClick={() => dismiss(t.id)}
              className="text-slate-400 hover:text-slate-600"
              aria-label="Dismiss"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}
