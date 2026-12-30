/** The live bar's button between Church Slides and ProPresenter, and what to
 * know while ProPresenter has the projector. */

import { useCallback, type MouseEvent } from "react";
import { ArrowLeftRight, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useConfirm } from "@/lib/confirm";
import { setAiMode } from "@/lib/aiDecisions";
import type { ProPresenterApi } from "@/lib/propresenter/useProPresenter";

/** Only there while ProPresenter is open on this computer. */
export function ProPresenterButton({ pp }: { pp: ProPresenterApi }) {
  if (!pp.running && !pp.showing) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-8 gap-1"
      onClick={(e) => {
        // A clicker's Space would press it again.
        e.currentTarget.blur();
        if (pp.showing) pp.takeBack();
        else pp.handOver();
      }}
      title={pp.showing ? "Show Church Slides on the projector" : "Show ProPresenter on the projector"}
    >
      <ArrowLeftRight className="size-4" />
      {pp.showing ? "Church Slides" : "ProPresenter"}
    </Button>
  );
}

/** Turning on control is always a choice, and one with its effect spelled out. */
export function useControlProPresenter(pp: ProPresenterApi) {
  const confirm = useConfirm();
  const { setControl } = pp;
  return useCallback(async () => {
    const ok = await confirm({
      title: "Control ProPresenter's slides?",
      message:
        "For this service, moving a slide here also moves it in ProPresenter. That includes the clicker, the band leader's screen, spoken requests, and the AI if it's on Auto.",
      confirmLabel: "Control ProPresenter",
    });
    if (ok) setControl(true);
  }, [confirm, setControl]);
}

/** Who moves ProPresenter's slides: never something to find out by accident,
 * least of all when it's the AI moving them. */
export function ProPresenterNotice({ pp, aiMoves, onControl }: { pp: ProPresenterApi; aiMoves: boolean; onControl: () => void }) {
  if (pp.control) {
    const can = pp.linked ? "is controlling" : "can control";
    const how = pp.linked
      ? "Move a slide in either program and both follow."
      : `Waiting: ${pp.connected ? "this isn't one of the service's songs, or it isn't in ProPresenter's playlist." : "it isn't answering."}${pp.showing ? " The clicker and arrow keys still move it." : ""}`;
    const stop = (e: MouseEvent<HTMLButtonElement>) => {
      // A clicker's Space would press it again.
      e.currentTarget.blur();
      pp.setControl(false);
    };
    return aiMoves ? (
      <div role="alert" className="flex items-center gap-4 bg-red-600 px-4 py-3 text-white" data-testid="pp-ai">
        <TriangleAlert className="size-8 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold leading-tight">The AI {can} ProPresenter's slides</p>
          <p className="text-sm">
            {pp.showing ? "ProPresenter is on the projector. " : ""}
            {how}
          </p>
        </div>
        <Button size="sm" variant="ghost" className="shrink-0 text-white hover:bg-white/20 hover:text-white" onClick={stop}>
          Stop controlling
        </Button>
        <Button
          size="sm"
          className="shrink-0 bg-white font-semibold text-red-700 hover:bg-white/90"
          onClick={(e) => {
            e.currentTarget.blur();
            void setAiMode("off").catch((err) => console.error("stopping the AI failed:", err));
          }}
          title="Turn the AI off"
        >
          Stop the AI
        </Button>
      </div>
    ) : (
      <div role="status" className="flex items-center gap-3 bg-amber-400 px-4 py-2 text-zinc-950" data-testid="pp-control">
        <ArrowLeftRight className="size-5 shrink-0" />
        <p className="min-w-0 flex-1 text-sm">
          <span className="font-bold">Church Slides {can} ProPresenter's slides.</span>{" "}
          {pp.showing ? "ProPresenter is on the projector. " : ""}
          {how}
        </p>
        <Button size="sm" className="shrink-0 bg-zinc-950 text-white hover:bg-zinc-800" onClick={stop}>
          Stop controlling
        </Button>
      </div>
    );
  }
  if (!pp.showing) return null;
  return (
    <div role="status" className="flex items-center gap-3 border-b border-border bg-muted/50 px-4 py-2 text-sm">
      <p className="min-w-0 flex-1">
        <span className="font-medium">ProPresenter is on the projector.</span>{" "}
        <span className="text-muted-foreground">
          {pp.connected
            ? "Church Slides follows its songs and leaves its slides alone. The AI waits."
            : "For the band's charts to follow it, turn on Enable Network in ProPresenter's Network settings."}
        </span>
      </p>
      {pp.connected && (
        <Button size="sm" variant="outline" className="shrink-0" onClick={onControl}>
          Control ProPresenter…
        </Button>
      )}
    </div>
  );
}
