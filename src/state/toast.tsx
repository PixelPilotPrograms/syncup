import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, Info, TriangleAlert, X, XCircle } from 'lucide-react';

type ToastKind = 'info' | 'success' | 'warning' | 'error';
type ToastItem = { id: number; kind: ToastKind; message: string };
type ToastContextValue = { toast: (message: string, kind?: ToastKind, durationMs?: number) => void };

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (message: string, kind: ToastKind = 'info', durationMs = 3800) => {
      const text = String(message || '').trim();
      if (!text) return;
      const id = nextId.current++;
      setItems((prev) => [...prev.slice(-3), { id, kind, message: text.slice(0, 300) }]);
      window.setTimeout(() => dismiss(id), Math.max(1500, durationMs));
    },
    [dismiss],
  );

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[120] flex flex-col items-center gap-2 px-4 sm:bottom-6 sm:items-end sm:px-6" aria-live="polite">
        {items.map((item) => {
          const Icon = item.kind === 'success' ? CheckCircle2 : item.kind === 'warning' ? TriangleAlert : item.kind === 'error' ? XCircle : Info;
          const color =
            item.kind === 'success'
              ? 'text-emerald-400'
              : item.kind === 'warning'
                ? 'text-amber-400'
                : item.kind === 'error'
                  ? 'text-rose-400'
                  : 'text-violet-300';
          return (
            <div
              key={item.id}
              className="glass pointer-events-auto flex max-w-md animate-slide-up items-start gap-3 rounded-2xl border px-4 py-3 text-sm shadow-lift"
              style={{ borderColor: 'var(--line-strong)', background: 'var(--panel)' }}
            >
              <Icon size={18} className={`mt-0.5 shrink-0 ${color}`} />
              <span className="flex-1 leading-snug text-[var(--text)]">{item.message}</span>
              <button type="button" onClick={() => dismiss(item.id)} className="text-[var(--text-3)] transition hover:text-[var(--text)]" aria-label="Dismiss notification">
                <X size={15} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
