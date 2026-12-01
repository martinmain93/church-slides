/**
 * The slides computer's own look: slides or scrolling, and the shared
 * colour, typeface, size and weight choices (`LookEditor.tsx`), saved on this
 * device as they're made (`saveDisplayLook`), so the stages in this window
 * and the audience window follow live. As a modal (operator top bar, setlist
 * header) and inline on the Display settings page (`DisplayLookControls`).
 *
 * With `override`, the modal edits a style that overrides the default —
 * scripture's, or one item's in a service — as on every client.
 */

import { Choice, ItemLookDialog, LookControls, LookDialog, Section, type LookOverride } from "@/components/presentation/LookEditor";
import { DEFAULT_LOOK, saveDisplayLook, useDisplayLook, type DisplayLook } from "@/lib/displayLook";
import { saveDisplayPref, useDisplayPref } from "@/lib/displayPrefs";
import type { DisplayPref } from "@/lib/presentation/flow";
import type { ReactNode } from "react";

export type { LookOverride } from "@/components/presentation/LookEditor";

const DISPLAYS: { value: DisplayPref; label: string; hint: string }[] = [
  {
    value: "auto",
    label: "Automatic",
    hint: "Scrolls with the singing while the AI follows; slides otherwise.",
  },
  { value: "slide", label: "Slides", hint: "One slide at a time." },
  {
    value: "continuous",
    label: "Scrolling",
    hint: "The whole song as one column, kept on the words being sung.",
  },
];

export function DisplayLookDialog({ onClose, override }: { onClose: () => void; override?: LookOverride }) {
  if (override) return <ItemLookDialog edit={override} onClose={onClose} />;
  return (
    <LookDialog
      title="Display look"
      description="Applies to all services on this computer — slides and scrolling lyrics alike."
      onClose={onClose}
    >
      {(done) => <DisplayLookControls footer={done} />}
    </LookDialog>
  );
}

/** This computer's look: slides or scrolling first, then the shared choices. */
export function DisplayLookControls({ footer }: { footer?: ReactNode }) {
  const look = useDisplayLook();
  const displayPref = useDisplayPref();
  const isDefault = (Object.keys(DEFAULT_LOOK) as (keyof DisplayLook)[]).every((k) => look[k] === DEFAULT_LOOK[k]);
  return (
    <LookControls
      look={look}
      onChange={saveDisplayLook}
      reset={{ label: "Reset to default", onClick: isDefault ? undefined : () => saveDisplayLook(DEFAULT_LOOK) }}
      footer={footer}
      lead={
        <Section label="Lyrics">
          <div role="radiogroup" aria-label="Lyrics" className="grid grid-cols-1 gap-1 sm:grid-cols-3">
            {DISPLAYS.map((o) => (
              <Choice key={o.value} checked={displayPref === o.value} onSelect={() => saveDisplayPref(o.value)}>
                <span className="text-sm font-medium">{o.label}</span>
                <span className="block text-[11px] text-muted-foreground">{o.hint}</span>
              </Choice>
            ))}
          </div>
        </Section>
      }
    />
  );
}
