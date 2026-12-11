import { keyColor } from "@/lib/chords/keyColor";
import { cn } from "@/lib/utils";

/** A song's key as white text in that key's colour (see `keyColor`).
 * A size class such as `size-6` sets the height. It widens for "F#m", unless
 * `circle` keeps every key the same round badge. */
export function KeyBadge({
  songKey,
  className = "",
  circle = false,
}: {
  songKey: string;
  className?: string;
  circle?: boolean;
}) {
  const sized = className.replace(/\bsize-(\S+)/, circle ? "h-$1 w-$1" : "h-$1 min-w-$1");
  return (
    <span
      title={`Key of ${songKey}`}
      role="img"
      aria-label={`Key of ${songKey}`}
      data-testid="key-badge"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold tracking-tight text-white",
        circle ? "overflow-hidden px-0.5 text-[10px] leading-none" : "h-8 min-w-8 px-1.5 text-xs",
        sized,
      )}
      style={{ backgroundColor: keyColor(songKey) }}
    >
      {songKey}
    </span>
  );
}
