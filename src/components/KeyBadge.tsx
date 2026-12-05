import { keyColor } from "@/lib/chords/keyColor";
import { cn } from "@/lib/utils";

/** A song's key as white text in a circle of that key's colour (see `keyColor`). */
/** A song key in its colour: a capsule, as on every app (a size class like
 * `size-6` sets its height; it widens for "F#m"). */
export function KeyBadge({ songKey, className = "" }: { songKey: string; className?: string }) {
  const sized = className.replace(/\bsize-(\S+)/, "h-$1 min-w-$1");
  return (
    <span
      title={`Key of ${songKey}`}
      role="img"
      aria-label={`Key of ${songKey}`}
      data-testid="key-badge"
      className={cn(
        "inline-flex h-8 min-w-8 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-semibold tracking-tight text-white",
        sized,
      )}
      style={{ backgroundColor: keyColor(songKey) }}
    >
      {songKey}
    </span>
  );
}
