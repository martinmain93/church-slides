/**
 * The "?" list of live keys, drawn from `PRESENTATION_KEYMAP` so it can't
 * drift from what the keys do. Operator view only: in a one-screen service
 * the window is the projector, and the room sees only the words.
 *
 * While it's open it takes every key: "?" or Escape closes it, and nothing
 * else moves or blanks the slides behind it (Escape doesn't also leave full
 * screen).
 */
import { useEffect, useRef, useState } from "react";

import { PRESENTATION_KEYMAP, liveKeyRows, matchKey } from "@/lib/presentation/keymap";
import { isTypingTarget } from "@/lib/slideKeys";

export function LiveKeysHelp() {
  const [open, setOpen] = useState(false);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onKey(ev: KeyboardEvent) {
      if (isTypingTarget(ev.target)) return;
      // Cmd/Ctrl keys belong to the app and the system (quit, hide, the menu).
      if (ev.metaKey || ev.ctrlKey) return;
      const isToggle = matchKey(PRESENTATION_KEYMAP, ev)?.action === "showKeys";
      if (!open) {
        // Not over another dialog: that dialog has the keys.
        if (isToggle && !ev.repeat && !document.querySelector('[aria-modal="true"], [role="menu"]')) setOpen(true);
        return;
      }
      // Capture phase: the live keys never see a key pressed while the list is up.
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if ((isToggle || ev.key === "Escape") && !ev.repeat) setOpen(false);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  // Focus moves into the list, so a screen reader hears it open, and back after.
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    card.current?.focus();
    return () => before?.focus?.();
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
      <div
        ref={card}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-lg border border-border bg-card p-5 text-foreground shadow-2xl outline-none"
      >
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
        <p className="mt-3 text-xs text-muted-foreground">
          Going to a slide brings back a blanked screen. Stop presenting ends the service. ? or Esc closes this.
        </p>
      </div>
    </div>
  );
}
