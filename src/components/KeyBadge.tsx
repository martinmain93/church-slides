import { cn } from "@/lib/utils";

/** A song's key: its letter, in the colour of the words around it. A size
 * class such as `size-6` sets the box it's centred in, so a column of them
 * lines up. */
export function KeyBadge({ songKey, className = "" }: { songKey: string; className?: string }) {
  return (
    <span
      title={`Key of ${songKey}`}
      role="img"
      aria-label={`Key of ${songKey}`}
      data-testid="key-badge"
      className={cn("inline-flex size-8 shrink-0 items-center justify-center whitespace-nowrap text-xs font-semibold leading-none", className)}
    >
      {songKey}
    </span>
  );
}
