/** Sync with ProPresenter: what has to be set up, ticked off as it's done, and
 * who changes the slides (docs/done/PROPRESENTER_AND_BAND_CHARTS.md). */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeftRight, Check, Loader2, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { buildContext, type PresentationItem } from "@/lib/presentation/state";
import { chooseEither, isEither, useMissingSongs, useProPresenterSetup } from "@/lib/propresenter/setup";
import { getSetlist } from "@/lib/tauri";
import { cn } from "@/lib/utils";

/** On the service's page, while ProPresenter is open on this computer. */
export function SyncWithProPresenterButton({ setlistId }: { setlistId: string }) {
  const running = useProPresenterSetup(5000, false)?.running ?? false;
  const [open, setOpen] = useState(false);
  const [either, setEither] = useState(() => isEither(setlistId));
  return (
    <>
      {running && (
        <Button
          size="sm"
          variant="outline"
          className={cn("h-8 gap-1.5 text-foreground", either && "bg-amber-400 text-zinc-950 hover:bg-amber-300")}
          onClick={() => setOpen(true)}
          data-testid="pp-sync"
        >
          <ArrowLeftRight className="size-3.5" />
          {either ? "Will control ProPresenter" : "Sync with ProPresenter"}
        </Button>
      )}
      {open && (
        <ProPresenterSyncDialog
          setlistId={setlistId}
          either={either}
          onClose={() => setOpen(false)}
          onDone={(on) => {
            chooseEither(setlistId, on);
            setEither(on);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

type State = "done" | "todo" | "later" | "looking" | "note";

export function ProPresenterSyncDialog({
  setlistId,
  either: chosen,
  onDone,
  onClose,
}: {
  setlistId: string;
  /** Our moves move its slides too. */
  either: boolean;
  onDone: (either: boolean) => void;
  onClose: () => void;
}) {
  const setup = useProPresenterSetup(1500, true);
  const [items, setItems] = useState<PresentationItem[] | null>(null);
  const [either, setEither] = useState(chosen);
  const doneRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let over = false;
    void getSetlist(setlistId)
      .then((detail) => !over && detail && setItems(buildContext(detail).items))
      .catch(() => undefined);
    return () => {
      over = true;
    };
  }, [setlistId]);
  const answering = setup?.answering ?? false;
  const missing = useMissingSongs(items, answering);

  useEffect(() => doneRef.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      // Don't let the presentation keymap also see it (it would exit).
      ev.preventDefault();
      ev.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const look = (done: boolean, ready: boolean): State => (!setup ? "looking" : done ? "done" : ready ? "todo" : "later");
  const running = setup?.running ?? false;
  const songs: State = !answering
    ? look(false, false)
    : missing === null
      ? "looking"
      : missing === "none"
        ? "todo"
        : missing.length > 0
          ? "note"
          : "done";

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pp-sync-title"
      // What picks a choice here mustn't also move a slide. A clicker's keys do.
      onKeyDown={(e) => {
        if (/^(Arrow|Enter$| $)/.test(e.key)) e.stopPropagation();
      }}
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
      data-testid="pp-sync-dialog"
    >
      <div className="flex max-h-full w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-lg bg-popover p-5 text-foreground shadow-2xl">
        <div>
          <h2 id="pp-sync-title" className="text-base font-semibold">
            Sync with ProPresenter
          </h2>
          <p className="text-xs text-muted-foreground">Each line ticks itself as you set it up.</p>
        </div>

        <ol className="flex flex-col gap-3">
          <Step state={look(running, true)} title="ProPresenter is open">
            Open ProPresenter on this computer.
          </Step>
          <Step state={look(answering, running)} title="Its network is on">
            {setup?.network ? (
              "It isn't answering. Look for a message in ProPresenter's window."
            ) : (
              <>
                In ProPresenter, open Settings, choose Network, and turn on Enable Network.
                <NetworkPicture />
                It has no password, so use Wi-Fi that only your team is on.
              </>
            )}
          </Step>
          <Step state={songs} title="This service's songs are in its playlist">
            {missing === "none" || missing === null
              ? "Open the playlist for this service in ProPresenter."
              : `Not found: ${missing.join(", ")}. That's fine if ProPresenter doesn't show ${missing.length > 1 ? "them" : "it"}.`}
          </Step>
          <Step state={look(setup?.projecting ?? false, running)} title="Its slides are on the projector">
            {setup?.projector
              ? "In ProPresenter's Screens menu, turn on Audience, and set its audience screen to the projector."
              : "Connect the projector as a second screen."}
          </Step>
        </ol>

        {answering && (
          <fieldset className="flex flex-col gap-2 border-t border-border pt-4">
            <legend className="float-left mb-1 text-sm font-semibold">Who changes the slides?</legend>
            <Choice checked={!either} onPick={() => setEither(false)} title="ProPresenter">
              The band&rsquo;s charts follow it. Nothing here moves its slides.
            </Choice>
            <Choice checked={either} onPick={() => setEither(true)} title="Either one, for this service">
              Moving a slide here moves ProPresenter&rsquo;s too: by hand, with the clicker, from the band leader&rsquo;s
              screen, by a spoken request, or by the AI on Auto.
            </Choice>
          </fieldset>
        )}

        <div className="flex justify-end">
          <Button ref={doneRef} type="button" size="sm" onClick={() => (answering ? onDone(either) : onClose())}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}

/** One line of the checklist. What to do shows only when it's this one's turn. */
function Step({ state, title, children }: { state: State; title: string; children: ReactNode }) {
  const says = { done: "Done", todo: "To do", later: "Later", looking: "Looking", note: "Worth a look" }[state];
  return (
    <li className="flex gap-3 text-sm" data-state={state}>
      <span
        className={cn(
          "mt-px flex size-5 shrink-0 items-center justify-center rounded-full border",
          state === "done" && "border-transparent bg-emerald-600 text-white",
          state === "note" && "border-transparent bg-amber-400 text-zinc-950",
          (state === "todo" || state === "later" || state === "looking") && "border-muted-foreground/50",
        )}
      >
        {state === "done" && <Check className="size-3.5" aria-hidden />}
        {state === "note" && <TriangleAlert className="size-3" aria-hidden />}
        {state === "looking" && <Loader2 className="size-3 animate-spin" aria-hidden />}
        <span className="sr-only">{says}</span>
      </span>
      <div className="min-w-0 flex-1">
        <div className={cn("font-medium", state === "later" && "text-muted-foreground")}>{title}</div>
        {(state === "todo" || state === "note") && <div className="mt-0.5 text-muted-foreground">{children}</div>}
      </div>
    </li>
  );
}

/** Where the switch is. Drawn, not a screenshot: theirs changes. */
function NetworkPicture() {
  return (
    <div className="my-2 flex h-24 overflow-hidden rounded-md border border-border text-xs" aria-hidden>
      <div className="flex w-28 flex-col justify-center gap-1.5 border-r border-border bg-muted/50 p-2">
        <span className="h-2 w-14 rounded bg-foreground/15" />
        <span className="h-2 w-16 rounded bg-foreground/15" />
        <span className="rounded bg-primary px-1.5 py-1 font-medium text-primary-foreground">Network</span>
        <span className="h-2 w-12 rounded bg-foreground/15" />
      </div>
      <div className="flex flex-1 items-center justify-center gap-3 text-foreground">
        Enable Network
        <span className="flex h-4 w-7 items-center justify-end rounded-full bg-emerald-600 p-0.5">
          <span className="size-3 rounded-full bg-white" />
        </span>
      </div>
    </div>
  );
}

function Choice({ checked, onPick, title, children }: { checked: boolean; onPick: () => void; title: string; children: ReactNode }) {
  return (
    <label className={cn("flex cursor-pointer gap-3 rounded-md border p-3 text-sm", checked ? "border-primary bg-primary/10" : "border-border")}>
      <input type="radio" name="pp-who" className="mt-1" checked={checked} onChange={onPick} />
      <span>
        <span className="block font-medium">{title}</span>
        <span className="block text-muted-foreground">{children}</span>
      </span>
    </label>
  );
}
