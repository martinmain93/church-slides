/**
 * A song's key in a service, and the way to play it in another key for that
 * service only: the key badge opens the key picker (`KeyPicker.tsx`), with
 * the song's usual key and the keys it's been played in. The band and leader
 * screens transpose the chart to the chosen key; the library song keeps its own.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { KeyBadge } from "@/components/KeyBadge";
import { KeyPopover, sameKey, ServiceKeyChoices } from "@/components/KeyPicker";
import type { SongKeys } from "@/core/songKeys";
import { useOptionalLibrary } from "@/library/context";
import { cn } from "@/lib/utils";

export function ServiceKeyBadge({
  songId,
  originalKey,
  serviceKey,
  onChange,
  className = "size-6 text-xs",
}: {
  /** The song, to show its usual key and the keys it's been played in. */
  songId?: string | null;
  /** The chart's written key, or null when the song has no chart (or no key on it). */
  originalKey: string | null;
  /** The key chosen for this service, or null for the chart's own. */
  serviceKey: string | null;
  onChange: (key: string | null) => void;
  className?: string;
}) {
  const library = useOptionalLibrary();
  const shown = serviceKey ?? originalKey;
  const changed = serviceKey !== null && originalKey !== null && !sameKey(serviceKey, originalKey);
  const title = !shown
    ? "Set the key for this service"
    : changed
      ? `In ${serviceKey} for this service (chords written in ${originalKey}): change it`
      : `Key of ${shown}: play it in another key for this service`;
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [keys, setKeys] = useState<SongKeys | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const open = anchor !== null;
  const close = useCallback(() => setAnchor(null), []);

  useEffect(() => {
    if (!open || !songId || !library) return;
    let live = true;
    library.getSongKeys(songId).then((k) => live && setKeys(k), () => undefined);
    return () => {
      live = false;
    };
  }, [open, songId, library]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => {
          // The badge sits on rows that select or drag on click.
          e.stopPropagation();
          setAnchor(open ? null : e.currentTarget.getBoundingClientRect());
        }}
        onPointerDown={(e) => e.stopPropagation()}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={title}
        title={title}
        data-testid="service-key"
        className={cn(
          "relative flex shrink-0 self-center rounded-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          // On touch, a 44px target around a small badge.
          "[@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:-inset-2.5 [@media(pointer:coarse)]:before:content-['']",
          changed && "ring-2 ring-foreground/70 ring-offset-1 ring-offset-background",
        )}
      >
        {shown ? (
          <KeyBadge songKey={shown} className={className} />
        ) : (
          <span
            className={cn(
              // Hidden until the row is hovered: most songs without a chart never need a key.
              // On a touch screen, where nothing hovers, it always shows.
              "inline-flex items-center justify-center rounded-full border border-dashed border-muted-foreground/50 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-hover/song:opacity-100 [@media(hover:none)]:opacity-100",
              className,
            )}
          >
            ♯
          </span>
        )}
      </button>
      {anchor && (
        <KeyPopover anchor={anchor} onClose={close} label="Key for this service">
          <ServiceKeyChoices
            writtenKey={originalKey}
            usualKey={keys?.usual_key ?? originalKey}
            played={keys?.played ?? []}
            range={keys?.key_range ?? null}
            shown={shown}
            onChange={(key) => {
              setAnchor(null);
              buttonRef.current?.focus();
              onChange(key);
            }}
          />
        </KeyPopover>
      )}
    </>
  );
}
