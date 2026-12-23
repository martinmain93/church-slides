/**
 * What the projected screen's blank state actually is: the operator's blank,
 * or the engine's "nobody is singing these words".
 *
 * The engine has decided this for a long time (`singing_state.blanking`) and
 * withheld its own slide moves while it was true, but no presenter view read
 * it — the debug panel showed "screen blanked" over a screen that wasn't. So a
 * live service sat on stale lyrics through prayer and long silences.
 *
 * Kept separate from the presentation state's `blankMode`, which is the
 * operator's: an automatic blank must not toggle their Blank button, and
 * lifting it must not undo a blank they chose.
 *
 *   - The operator's blank always wins.
 *   - Only while the AI is driving (`active`). Watching or off, the operator
 *     is driving, and the screen is theirs.
 *   - Never over a passage a person put up: someone reading Jeremiah 29:11
 *     aloud is exactly "nobody singing", and the verse is the point.
 *   - A person moving the slide means "show this" (`lift`): the words stay up
 *     until someone has sung and gone quiet again. So does taking their own
 *     blank off (the button, B, or a leader's Show): the room may have been
 *     quiet for long enough under it that this one would keep the screen black.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import type { BlankMode } from "@/lib/presentation/state";
import { useSingingState } from "@/lib/singingState";

export interface AutoBlank {
  /** What the screen shows. */
  blankMode: BlankMode;
  /** Blank only because nobody is singing — for the operator's indicator. */
  auto: boolean;
  /** A person moved the slide: show it. Does nothing when not blanked. */
  lift: () => void;
}

export function useAutoBlank(
  manual: BlankMode,
  aiActive: boolean,
  passageUp: boolean,
): AutoBlank {
  const singing = useSingingState();
  const [lifted, setLifted] = useState(false);
  const blankingRef = useRef(singing.blanking);
  blankingRef.current = singing.blanking;
  useEffect(() => {
    if (!singing.blanking) setLifted(false);
  }, [singing.blanking]);
  const lift = useCallback(() => {
    if (blankingRef.current) setLifted(true);
  }, []);
  const wasManual = useRef(manual);
  useEffect(() => {
    if (wasManual.current !== "none" && manual === "none") lift();
    wasManual.current = manual;
  }, [manual, lift]);
  if (manual !== "none") return { blankMode: manual, auto: false, lift };
  const auto = aiActive && singing.blanking && !lifted && !passageUp;
  return { blankMode: auto ? "black" : "none", auto, lift };
}
