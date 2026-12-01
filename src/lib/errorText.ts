/** A rejected promise's error, as one line to show. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
