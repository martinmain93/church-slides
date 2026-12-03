/**
 * Pure slide-rendering surface. Bold centered text, auto-fitted to the
 * available space, on the backdrop of the current `DisplayLook` (white on
 * black by default — see `StageSurface`).
 *
 * Receives the current slide + blank-mode and renders accordingly. No
 * logic; the parent (PresentationView) owns state.
 */

import { useRef } from "react";

import { StageSurface, inkStyle } from "@/components/presentation/StageSurface";
import { lineFitStyle, useSlideFit } from "@/components/presentation/useSlideFit";
import { useContainerUnits } from "@/lib/containerUnits";
import { scaledClamp, useStageLook } from "@/lib/look";
import type { ParsedSlide } from "@/lib/parseSong";
import type { BlankMode } from "@/lib/presentation/state";

interface Props {
  slide: ParsedSlide | undefined;
  blankMode: BlankMode;
}

export function SlideStage({ slide, blankMode }: Props) {
  const { ref, cqw } = useContainerUnits<HTMLDivElement>();
  const look = useStageLook();
  // Either blank hides the lyrics; the surface paints the blank itself.
  const showLyrics = blankMode === "none" && slide;
  // "Even out lines": balanced wrapping, and size and spacing nudged towards
  // the song's usual width (`useSlideFit`).
  const textRef = useRef<HTMLDivElement | null>(null);
  const fit = useSlideFit(look.fit && showLyrics ? slide.lyrics : undefined, look, textRef);
  return (
    <StageSurface blankMode={blankMode}>
      {/* `container-type: inline-size` + `cqw` rather than `vw`: the lyrics
          must size to the region they occupy, not to the window. They are the
          same thing until something takes width away from them — a scripture
          pane — at which point a `vw` clamp keeps sizing for the full screen
          and overruns. Identical rendering when this is the only thing on the
          stage.

          Sized through `cqw()` rather than a Tailwind arbitrary-value class:
          on a web view without container units, that class was dropped and
          the lyrics fell to 16px. See `useContainerUnits`. */}
      <div
        ref={ref}
        className="flex h-full w-full items-center justify-center px-12 py-16"
        style={{ containerType: "inline-size" }}
      >
        {showLyrics && (
          <div
            ref={textRef}
            className="text-center font-bold leading-tight"
            style={{
              ...inkStyle(look),
              maxWidth: cqw(90),
              fontSize:
                fit.scale === 1
                  ? scaledClamp(look, 2, cqw, 5, 5)
                  : `calc(${scaledClamp(look, 2, cqw, 5, 5)} * ${+fit.scale.toFixed(4)})`,
            }}
          >
            {slide.lyrics.split("\n").map((line, i) => (
              <div key={i} style={look.fit ? { textWrap: "balance", ...lineFitStyle(look, fit, i) } : undefined}>
                {line || " "}
              </div>
            ))}
          </div>
        )}
      </div>
    </StageSurface>
  );
}
