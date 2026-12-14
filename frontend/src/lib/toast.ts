/**
 * Tiny toast store: any code can call showToast("Saved", "ok") and the
 * <Toaster /> component shows it at the bottom of the screen. Each toast
 * hides itself after `ms` milliseconds. No React here, so it is easy to test.
 */

export type ToastKind = "ok" | "error" | "info";

export interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
}

type Listener = (toasts: Toast[]) => void;

/** At most this many toasts on screen; older ones are dropped first. */
export const MAX_TOASTS = 3;

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<Listener>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit() {
  for (const l of listeners) l(toasts);
}

/** Show a message. Returns its id (so it can be closed early). */
export function showToast(message: string, kind: ToastKind = "info", ms = 3000): number {
  const id = nextId++;
  toasts = [...toasts, { id, message, kind }].slice(-MAX_TOASTS);
  if (ms > 0) timers.set(id, setTimeout(() => dismissToast(id), ms));
  emit();
  return id;
}

/** Remove one toast now (close button or timer). */
export function dismissToast(id: number): void {
  const t = timers.get(id);
  if (t) clearTimeout(t);
  timers.delete(id);
  const before = toasts.length;
  toasts = toasts.filter((x) => x.id !== id);
  if (toasts.length !== before) emit();
}

/** Listen for changes. Returns an "unsubscribe" function. */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Current toasts (newest last). */
export function getToasts(): Toast[] {
  return toasts;
}

/** Test helper: clear everything. */
export function resetToasts(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  toasts = [];
  emit();
}
