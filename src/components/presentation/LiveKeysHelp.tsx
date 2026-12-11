/**
 * The "?" list of live keys, drawn from `PRESENTATION_KEYMAP` so it can't
 * drift from what the keys do. "?" or Escape closes it; while it's open,
 * Escape closes only the list (it doesn't also leave full screen).
 */
import { useEffect, useState } from "react";

import { PRESENTATION_KEYMAP, liveKeyRows, matchKey } from "@/lib/presentation/keymap";

function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  );
}

export function LiveKeysHelp() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKey(ev: KeyboardEvent) {
      if (typing(ev.target)) return;
      if (open && ev.key === "Escape") {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        setOpen(false);
        return;
      }
      if (matchKey(PRESENTATION_KEYMAP, ev)?.action === "showKeys") setOpen((o) => !o);
    }
    // Capture, so Escape reaches the list before the live keys see it.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-keys-title"
      onClick={() => setOpen(false)}
      data-testid="live-keys-help"
    >
      <div className="w-full max-w-sm rounded-lg border border-border bg-card p-5 text-foreground shadow-2xl">
        <h2 id="live-keys-title" className="mb-3 text-base font-semibold">
          Keys during a service
        </h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {liveKeyRows().map((row) => (
            <div key={row.description} className="contents">
              <dt className="flex flex-wrap gap-1">
                {row.keys.map((k) => (
                  <kbd key={k} className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs">
                    {k}
                  </kbd>
                ))}
              </dt>
              <dd className="text-muted-foreground">{row.description}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">Exit or End finishes the service.</p>
      </div>
    </div>
  );
}
