/**
 * Tiny toast notification system. Context-based — `useToast()` returns
 * imperative methods, `<ToastViewport />` renders the queue. No deps.
 *
 * Usage:
 *   const toast = useToast();
 *   toast.success("Library exported");
 *   toast.error("Save failed: …");
 *
 * Cmd+Z (Ctrl+Z off a Mac) takes back the page's newest change (`undo.ts`),
 * else the newest "Undo" toast on screen, unless the key is typing in a
 * field, which keeps its own undo.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { cn } from "@/lib/utils";
import { pageCovered } from "@/lib/pageShortcuts";
import { runNewestUndo } from "@/lib/undo";

export type ToastVariant = "info" | "success" | "error";

interface Toast {
  id: number;
  message: string;
  variant: ToastVariant;
  /** ms; 0 = sticky until dismissed */
  duration: number;
  /** A button on the toast, like "Undo"; using it dismisses the toast. */
  action?: ToastAction;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastApi {
  show(message: string, opts?: { variant?: ToastVariant; duration?: number; action?: ToastAction }): number;
  success(message: string, duration?: number): number;
  error(message: string, duration?: number): number;
  dismiss(id: number): void;
}

const ToastContext = createContext<ToastApi | null>(null);

interface ProviderProps {
  children: ReactNode;
}

export function ToastProvider({ children }: ProviderProps) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const idRef = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const show = useCallback<ToastApi["show"]>(
    (message, opts) => {
      const id = idRef.current++;
      const toast: Toast = {
        id,
        message,
        variant: opts?.variant ?? "info",
        duration: opts?.duration ?? 4000,
        action: opts?.action,
      };
      setToasts((prev) => [...prev, toast]);
      if (toast.duration > 0) {
        setTimeout(() => dismiss(id), toast.duration);
      }
      return id;
    },
    [dismiss],
  );

  // Cmd/Ctrl+Z: the newest Undo still on screen.
  const toastsRef = useRef(toasts);
  toastsRef.current = toasts;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "z" || e.shiftKey || e.altKey) return;
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.defaultPrevented || isTextField(e.target)) return;
      // Not behind a dialog or a menu: the question on screen comes first.
      if (pageCovered()) return;
      // The page's newest change (`undo.ts`), whether or not its toast is up.
      if (runNewestUndo()) {
        e.preventDefault();
        return;
      }
      const last = [...toastsRef.current].reverse().find((t) => t.action?.label === "Undo");
      if (!last) return;
      e.preventDefault();
      dismiss(last.id);
      last.action!.onClick();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dismiss]);

  const api: ToastApi = {
    show,
    success: (m, d) => show(m, { variant: "success", duration: d }),
    error: (m, d) => show(m, { variant: "error", duration: d ?? 6000 }),
    dismiss,
  };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

function isTextField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return el.closest("input, textarea, select, [contenteditable='true']") !== null;
}

/** For components that also render outside the app shell (tests, other
 * windows): toasts when there's somewhere to show them, null otherwise. */
export function useOptionalToast(): ToastApi | null {
  return useContext(ToastContext);
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used inside a ToastProvider");
  }
  return ctx;
}

interface ViewportProps {
  toasts: Toast[];
  onDismiss: (id: number) => void;
}

function ToastViewport({ toasts, onDismiss }: ViewportProps) {
  return (
    <div
      role="region"
      aria-label="Notifications"
      // Full width on a phone; above the web app's bottom tab bar there.
      className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col gap-2 sm:left-auto sm:w-80 [.web-app_&]:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:[.web-app_&]:bottom-4"
    >
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} onDismiss={() => onDismiss(t.id)} />
      ))}
    </div>
  );
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  // Brief slide-in
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setShown(true), 10);
    return () => window.clearTimeout(id);
  }, []);

  const variantClasses: Record<ToastVariant, string> = {
    info: "border-border bg-card text-card-foreground",
    success: "border-emerald-500/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-100",
    error: "border-rose-500/40 bg-rose-50 text-rose-900 dark:bg-rose-500/15 dark:text-rose-100",
  };

  return (
    <div
      role="status"
      data-testid="toast"
      data-variant={toast.variant}
      className={cn(
        "pointer-events-auto rounded-md border px-4 py-3 text-sm shadow-md transition-all",
        variantClasses[toast.variant],
        shown ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="leading-snug">{toast.message}</span>
        {toast.action && (
          <button
            type="button"
            onClick={() => {
              onDismiss();
              toast.action!.onClick();
            }}
            title={toast.action.label === "Undo" ? `Undo (${undoKeyLabel()})` : undefined}
            className="-my-1 shrink-0 rounded px-1.5 py-1 text-sm font-medium underline"
          >
            {toast.action.label}
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs opacity-60 hover:opacity-100"
          aria-label="Dismiss"
        >
          ×
        </button>
      </div>
    </div>
  );
}

function undoKeyLabel(): string {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘Z" : "Ctrl+Z";
}
