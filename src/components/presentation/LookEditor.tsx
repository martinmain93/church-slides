/**
 * How lyrics look on the screen — colours, typeface, size, weight, spacing
 * and capitals — with
 * a live preview: the real `SlideStage` at projector size, scaled down, so
 * what's picked here is what the room gets. One editor for every client:
 * the slides computer's own look (`DisplayLookDialog.tsx`, which adds slides
 * or scrolling and saves on this device) and one item's look in a service,
 * on the desktop and the web alike (`ItemLookDialog`).
 */

import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { FONT_PICKER_OPEN, FontPicker } from "@/components/presentation/FontPicker";
import { SlideStage } from "@/components/presentation/SlideStage";
import {
  DisplayLookContext,
  THEME_OPTIONS,
  type DisplayLook,
} from "@/lib/look";
import { TONE_SNAP, toneName, toneTrack } from "@/lib/tones";
import type { ParsedSlide } from "@/lib/parseSong";
import { cn } from "@/lib/utils";

function sample(lyrics: string): ParsedSlide {
  return {
    id: "display-look-sample",
    section: { type: "verse", number: 1 },
    order_in_song: 0,
    order_in_section: 0,
    lyrics,
    words: lyrics.split(/\s+/),
  };
}

const SAMPLE = sample(
  "Amazing grace, how sweet the sound\nThat saved a wretch like me\nI once was lost, but now am found\nWas blind, but now I see",
);
const SWATCH = sample("Amazing grace");

/** A style that overrides the default for some of what's on screen. */
export interface LookOverride {
  title: string;
  description: string;
  value: DisplayLook;
  onChange: (look: DisplayLook) => void;
  /** Drop the override. Absent while there's nothing to drop. */
  onUseDefault?: () => void;
}

/** The modal the choices open in. */
export function LookDialog({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  /** The choices; given the Done button for their footer. */
  children: (done: ReactNode) => ReactNode;
}) {
  // Focus Done for Enter/Escape, but don't let that scroll the modal to its
  // bottom — the lyrics choice at the top is what most people came for.
  const doneRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => doneRef.current?.focus({ preventScroll: true }), []);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      // An open typeface list closes first, by itself.
      if (document.querySelector(`[${FONT_PICKER_OPEN}]`)) return;
      // Don't let the presentation keymap also see it (it would exit).
      ev.preventDefault();
      ev.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="display-look-title"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-full w-full max-w-xl flex-col overflow-y-auto rounded-lg border border-border bg-card p-5 text-foreground shadow-2xl">
        <h2 id="display-look-title" className="text-base font-semibold">
          {title}
        </h2>
        <p className="mb-4 text-xs text-muted-foreground">
          {description}
        </p>
        {children(
          <Button ref={doneRef} type="button" size="sm" onClick={onClose}>
            Done
          </Button>,
        )}
      </div>
    </div>
  );
}

/** One item's own look in a service (or scripture's): the choices, and
 * "Use default style" to drop it. */
export function ItemLookDialog({ edit, onClose }: { edit: LookOverride; onClose: () => void }) {
  return (
    <LookDialog title={edit.title} description={edit.description} onClose={onClose}>
      {(done) => (
        <LookControls
          look={edit.value}
          onChange={edit.onChange}
          reset={{ label: "Use default style", onClick: edit.onUseDefault }}
          footer={done}
        />
      )}
    </LookDialog>
  );
}

/** Persist at most this often while a slider moves: the preview follows
 * every step, the projector and the library a few times a second. */
const COMMIT_EVERY_MS = 150;

/**
 * The look being edited, ahead of the saved one: a slider updates it on
 * every step and saves it throttled; a click saves at once. A change from
 * elsewhere (another window, a sync) replaces it.
 */
function useDraft(look: DisplayLook, onChange: (look: DisplayLook) => void) {
  const [draft, setDraft] = useState(look);
  const saved = useRef(JSON.stringify(look));
  const pending = useRef<DisplayLook | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAt = useRef(0);
  const save = useRef(onChange);
  save.current = onChange;

  useEffect(() => {
    const key = JSON.stringify(look);
    if (key === saved.current) return;
    saved.current = key;
    setDraft(look);
  }, [look]);

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    if (!next) return;
    saved.current = JSON.stringify(next);
    lastAt.current = Date.now();
    save.current(next);
  };
  // Leaving mid-drag still saves where the slider ended.
  useEffect(() => flush, []);

  const update = (next: DisplayLook, now: boolean) => {
    setDraft(next);
    pending.current = next;
    const wait = COMMIT_EVERY_MS - (Date.now() - lastAt.current);
    if (now || wait <= 0) flush();
    else if (!timer.current) timer.current = setTimeout(flush, wait);
  };
  return [draft, update] as const;
}

/** Text options away from their defaults, for the collapsed summary. */
function changedText(look: DisplayLook): string | null {
  const parts = [
    look.size !== 0 && "size",
    look.weight !== 0 && "weight",
    look.lineSpacing !== 0 && "line spacing",
    look.wordSpacing !== 0 && "word spacing",
    look.caps && "all caps",
    look.fit && "even lines",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/** The choices, with a live preview. */
export function LookControls({
  look: saved,
  onChange,
  reset,
  lead,
  footer,
}: {
  look: DisplayLook;
  onChange: (look: DisplayLook) => void;
  /** The button that goes back to the default; disabled without `onClick`. */
  reset: { label: string; onClick?: () => void };
  /** Choices before these (the slides computer's slides or scrolling). */
  lead?: ReactNode;
  footer?: ReactNode;
}) {
  const [look, update] = useDraft(saved, onChange);
  const [textOpen, setTextOpen] = useState(false);
  const set = (patch: Partial<DisplayLook>) => update({ ...look, ...patch }, true);
  const slide = (patch: Partial<DisplayLook>) => update({ ...look, ...patch }, false);
  const changed = changedText(look);
  return (
    <>
      {lead}
      {/* Capped: inline on the settings page the card is wider than the
          dialog, and a full-width preview pushed every choice off screen. */}
      <ScaledPreview look={look} slide={SAMPLE} className="mx-auto mb-5 max-w-md" />

      <Section label="Colours">
        <div role="radiogroup" aria-label="Colours" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {THEME_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={look.theme === o.value}
              title={o.hint}
              onClick={() => set({ theme: o.value })}
              className={cn(
                "rounded-md border p-1.5 text-left text-xs transition-colors",
                look.theme === o.value
                  ? "border-primary ring-1 ring-primary"
                  : "border-border hover:border-foreground/40",
              )}
            >
              <ScaledPreview look={{ ...look, theme: o.value }} slide={SWATCH} still />
              <div className="mt-1.5 px-0.5 font-medium">{o.label}</div>
            </button>
          ))}
        </div>
        {look.theme === "gradient" && (
          <div className="mt-3">
            <LookSlider
              label="Tone"
              value={look.tone}
              onChange={(tone) => slide({ tone })}
              ends={["Dark skies", "Light skies"]}
              readout={toneName(look.tone)}
              snap={TONE_SNAP}
              trackStyle={{ background: toneTrack(), height: "0.75rem" }}
            />
          </div>
        )}
      </Section>

      <Section label="Typeface">
        <FontPicker look={look} onPick={(font) => set({ font })} />
      </Section>

      <section className="mb-4">
        <button
          type="button"
          aria-expanded={textOpen}
          onClick={() => setTextOpen((open) => !open)}
          className="flex w-full items-center gap-1.5 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground hover:text-foreground"
        >
          <ChevronRight className={cn("size-3.5 transition-transform", textOpen && "rotate-90")} />
          Size and spacing
          {!textOpen && changed && (
            <span className="ml-1 truncate normal-case tracking-normal text-primary">· {changed}</span>
          )}
        </button>
        {textOpen && (
          <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            <LookSlider label="Size" value={look.size} onChange={(size) => slide({ size })} ends={["Smaller", "Larger"]} />
            <LookSlider
              label="Weight"
              value={look.weight}
              onChange={(weight) => slide({ weight })}
              ends={["Lighter", "Heavier"]}
            />
            <LookSlider
              label="Line spacing"
              value={look.lineSpacing}
              onChange={(lineSpacing) => slide({ lineSpacing })}
              ends={["Tighter", "Looser"]}
            />
            <LookSlider
              label="Word spacing"
              value={look.wordSpacing}
              onChange={(wordSpacing) => slide({ wordSpacing })}
              ends={["Tighter", "Wider"]}
            />
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Toggle on={look.caps} onToggle={() => set({ caps: !look.caps })} mark="AA">
                All caps
              </Toggle>
              <Toggle
                on={look.fit}
                onToggle={() => set({ fit: !look.fit })}
                mark="≡"
                title="Splits long lines evenly, and nudges size and spacing so a song's slides look alike"
              >
                Even out lines
              </Toggle>
            </div>
          </div>
        )}
      </section>

      <div className="mt-2 flex items-center justify-between">
        <Button type="button" variant="ghost" size="sm" onClick={reset.onClick} disabled={!reset.onClick}>
          {reset.label}
        </Button>
        {footer}
      </div>
    </>
  );
}

/** An on/off choice, as one button that stays pressed while on. */
function Toggle({
  on,
  onToggle,
  mark,
  title,
  children,
}: {
  on: boolean;
  onToggle: () => void;
  mark: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      onClick={onToggle}
      className={cn(
        "flex h-8 items-center gap-2 rounded-md border px-3 text-xs transition-colors",
        on
          ? "border-primary bg-accent font-medium text-accent-foreground ring-1 ring-primary"
          : "border-border text-muted-foreground hover:text-foreground",
      )}
    >
      <span aria-hidden className="font-semibold tracking-wide">
        {mark}
      </span>
      {children}
    </button>
  );
}

/**
 * A setting from -1 to 1 with its default, 0, in the middle — marked by a
 * dot that puts it back when clicked. Within `snap` of the middle it sits on
 * the default, so finding it again by hand is easy.
 */
function LookSlider({
  label,
  value,
  onChange,
  ends,
  readout,
  snap = 0.04,
  trackStyle,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  ends: [string, string];
  readout?: string;
  snap?: number;
  trackStyle?: CSSProperties;
}) {
  const atDefault = value === 0;
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-xs">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground">{readout ?? (atDefault ? "Default" : "")}</span>
      </div>
      <div className="relative h-6">
        <div
          aria-hidden
          className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full border border-border bg-muted"
          style={trackStyle}
        />
        <button
          type="button"
          tabIndex={-1}
          title="Back to the default"
          aria-label={`${label}: back to the default`}
          onClick={() => onChange(0)}
          className="absolute left-1/2 top-1/2 z-10 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/70 ring-2 ring-background"
        />
        <input
          type="range"
          aria-label={label}
          min={-1}
          max={1}
          step={0.01}
          value={value}
          onChange={(ev) => {
            const v = Number(ev.target.value);
            onChange(Math.abs(v) <= snap ? 0 : v);
          }}
          onDoubleClick={() => onChange(0)}
          className="look-slider absolute inset-0 z-20 h-6 w-full"
        />
      </div>
      <div className="mt-0.5 flex justify-between text-[10px] text-muted-foreground">
        <span>{ends[0]}</span>
        <span>{ends[1]}</span>
      </div>
    </div>
  );
}

export function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="mb-4">
      <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </h3>
      {children}
    </section>
  );
}

export function Choice({
  checked,
  onSelect,
  children,
}: {
  checked: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      className={cn(
        "rounded-md border px-3 py-2 text-left transition-colors",
        checked ? "border-primary bg-accent/40 ring-1 ring-primary" : "border-border hover:border-foreground/40",
      )}
    >
      {children}
    </button>
  );
}

/** Nominal projector size the previews are scaled down from. */
const STAGE_W = 1280;
const STAGE_H = 720;

/**
 * `SlideStage` rendered at projector size and transform-scaled to fit, so
 * type, bevels and fringes keep their real proportions in a thumbnail.
 */
function ScaledPreview({
  look,
  slide,
  className,
  still,
}: {
  look: DisplayLook;
  slide: ParsedSlide;
  className?: string;
  /** Hold moving colour still: a swatch, not a second moving screen. */
  still?: boolean;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const apply = () => setScale(el.clientWidth / STAGE_W);
    apply();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={boxRef}
      // `shrink-0`: in the dialog's scrolling flex column an overflow-hidden
      // 16:9 box may otherwise shrink to nothing when the window is short.
      className={cn(
        "relative aspect-video w-full shrink-0 overflow-hidden rounded bg-black",
        still && "look-still",
        className,
      )}
    >
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{
          width: STAGE_W,
          height: STAGE_H,
          transform: `scale(${scale})`,
          visibility: scale > 0 ? "visible" : "hidden",
        }}
      >
        <DisplayLookContext.Provider value={look}>
          <SlideStage slide={slide} blankMode="none" />
        </DisplayLookContext.Provider>
      </div>
    </div>
  );
}
