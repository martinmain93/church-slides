import { keyColor } from "@/lib/chords/keyColor";
import { cn } from "@/lib/utils";

/** A song's key as white text in that key's colour (see `keyColor`): always a
 * circle, "F#m" as much as "G", so a column of them lines up. A size class
 * such as `size-6` sets it, with the text size for one or two characters. */
export function KeyBadge({ songKey, className = "" }: { songKey: string; className?: string }) {
  return (
    <span
      title={`Key of ${songKey}`}
      role="img"
      aria-label={`Key of ${songKey}`}
      data-testid="key-badge"
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold leading-none tracking-tight text-white",
        className,
      )}
      style={{ backgroundColor: keyColor(songKey) }}
    >
      {songKey.length > 2 ? <span className="text-[0.8em] tracking-tighter">{songKey}</span> : songKey}
    </span>
  );
}
