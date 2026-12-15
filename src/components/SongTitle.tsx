/** A song's title as lists show it: with what tells it from another song of
 * the same title, in brackets and quieter (`core/songCopies.ts`). */
export function SongTitle({ title, hint }: { title: string; hint?: string | null }) {
  return (
    <>
      {title || "Untitled"}
      {hint && <span className="font-normal text-muted-foreground" data-testid="copy-hint"> ({hint})</span>}
    </>
  );
}
