/** "Join with an invite": paste the link someone on the team sent. */

import { useState } from "react";

import { Button } from "@/components/ui/button";

export function JoinWithInvite({ onJoin }: { onJoin: (invite: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return (
      <button type="button" className="h-11 px-3 text-sm text-muted-foreground underline hover:text-foreground" onClick={() => setOpen(true)}>
        Join with an invite
      </button>
    );
  }
  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      await onJoin(link.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="w-full max-w-sm space-y-2 text-left"
      onSubmit={(e) => {
        e.preventDefault();
        if (link.trim() && !busy) void join();
      }}
    >
      <input
        autoFocus
        aria-label="Invite link"
        placeholder="Paste the invite link"
        value={link}
        onChange={(e) => setLink(e.target.value)}
        className="h-11 w-full rounded-md border border-transparent bg-foreground/[0.06] px-3 text-base"
      />
      <div className="flex gap-2">
        <Button type="submit" className="h-11 px-4" disabled={busy || !link.trim()}>
          {busy ? "Joining…" : "Join"}
        </Button>
        <Button type="button" variant="ghost" className="h-11 px-4" onClick={() => (setOpen(false), setError(null))}>
          Cancel
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </form>
  );
}
