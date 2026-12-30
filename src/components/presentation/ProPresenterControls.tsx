/** The live bar's button between Church Slides and ProPresenter, and what to
 * know while ProPresenter has the projector. */

import { ArrowLeftRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { ProPresenterApi } from "@/lib/propresenter/useProPresenter";

/** Only there while ProPresenter is open on this computer. */
export function ProPresenterButton({ pp }: { pp: ProPresenterApi }) {
  if (!pp.running && !pp.showing) return null;
  return (
    <Button
      variant={pp.showing ? "default" : "outline"}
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

export function ProPresenterNotice({ pp }: { pp: ProPresenterApi }) {
  if (!pp.showing) return null;
  return (
    <div role="status" className="border-b border-border bg-muted/50 px-4 py-2 text-sm">
      <span className="font-medium">ProPresenter is on the projector.</span>{" "}
      <span className="text-muted-foreground">
        {pp.connected
          ? "The clicker and arrow keys move its slides, and the band's charts follow its words."
          : "For the clicker and the band's charts, turn on Enable Network in ProPresenter's Network settings."}
      </span>
    </div>
  );
}
