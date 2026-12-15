/**
 * "Delete all my data": one button, then what to delete (this device, or this
 * device and the account), then the word "delete" typed to confirm. Shared by
 * the desktop's Settings → Account and the web app's Account page.
 */
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/InfoTip";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const WORD = "delete";

const where = (device: "computer" | "browser") => (device === "computer" ? "on this computer" : "in this browser");

export function DeleteAllData({
  device,
  signedIn,
  onDelete,
}: {
  /** "computer" or "browser": where this runs, in the words people see. */
  device: "computer" | "browser";
  signedIn: boolean;
  /** Does it (and restarts or signs out). Throws with a message to show. */
  onDelete: (account: boolean) => Promise<void>;
}) {
  const [step, setStep] = useState<null | "choose" | "account" | "device">(null);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <Button variant="outline" size="sm" className="self-start text-destructive" onClick={() => setStep("choose")} data-testid="delete-all-data">
          Delete all my data…
        </Button>
        <InfoTip>
          {`Everything Church Slides keeps ${where(device)}: libraries, Ask's conversations and notes, recordings and settings. You can also delete your account. Organizations you're in keep their songs and services.`}
        </InfoTip>
      </div>
      {step && (
        <Dialog onCancel={() => setStep(null)}>
          {step === "choose" ? (
            <Choose device={device} signedIn={signedIn} onPick={setStep} onCancel={() => setStep(null)} />
          ) : (
            <Confirm device={device} account={step === "account"} onDelete={onDelete} onCancel={() => setStep(null)} />
          )}
        </Dialog>
      )}
    </div>
  );
}

function Dialog({ children, onCancel }: { children: React.ReactNode; onCancel: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-all-title"
      onClick={(e) => e.target === e.currentTarget && onCancel()}
    >
      <div className="w-full max-w-sm rounded-lg border border-border bg-card p-5 shadow-2xl">{children}</div>
    </div>
  );
}

function Choose({
  device,
  signedIn,
  onPick,
  onCancel,
}: {
  device: "computer" | "browser";
  signedIn: boolean;
  onPick: (s: "device" | "account") => void;
  onCancel: () => void;
}) {
  const option = (pick: "device" | "account", title: string, detail: string) => (
    <button
      type="button"
      className="flex min-h-11 w-full flex-col items-start gap-0.5 rounded-md border border-border px-3 py-2 text-left hover:bg-muted"
      onClick={() => onPick(pick)}
      data-testid={`delete-all-${pick}`}
    >
      <span className="text-sm font-medium text-foreground">{title}</span>
      <span className="text-xs text-muted-foreground">{detail}</span>
    </button>
  );
  return (
    <>
      <h2 id="delete-all-title" className="mb-3 text-base font-semibold text-foreground">
        Delete all my data
      </h2>
      <div className="flex flex-col gap-2">
        {option("device", `Only what's ${where(device)}`, "Your account and your organizations' songs and services stay.")}
        {signedIn && option("account", `My account too`, "You leave your organizations. Any you own alone are deleted too.")}
      </div>
      <div className="mt-4 flex justify-end">
        <Button variant="ghost" size="sm" onClick={onCancel} autoFocus>
          Cancel
        </Button>
      </div>
    </>
  );
}

function Confirm({
  device,
  account,
  onDelete,
  onCancel,
}: {
  device: "computer" | "browser";
  account: boolean;
  onDelete: (account: boolean) => Promise<void>;
  onCancel: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const ok = typed.trim().toLowerCase() === WORD;
  const go = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(account);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <h2 id="delete-all-title" className="mb-2 text-base font-semibold text-foreground">
        {account ? "Delete your account and everything here?" : `Delete everything ${where(device)}?`}
      </h2>
      <p className="text-sm text-muted-foreground">
        {account
          ? `Your account goes, and everything Church Slides keeps ${where(device)}. This can't be undone.`
          : `Libraries, Ask's conversations and notes, recordings and settings ${where(device)} go. This can't be undone.`}
      </p>
      <label className="mt-4 block text-sm text-foreground" htmlFor="delete-all-word">
        Type <span className="font-semibold">{WORD}</span> to confirm
      </label>
      <Input
        id="delete-all-word"
        ref={input}
        className="mt-1"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        autoFocus
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        disabled={busy}
        data-testid="delete-all-word"
      />
      {error && (
        <p className="mt-2 text-sm text-red-600 dark:text-red-400" role="alert" data-testid="delete-all-error">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" size="sm" disabled={!ok || busy} className={cn("min-w-[5rem]")} data-testid="delete-all-confirm">
          {busy ? "Deleting…" : "Delete"}
        </Button>
      </div>
    </form>
  );
}
