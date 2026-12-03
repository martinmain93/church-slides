/**
 * The look's typeface, as a dropdown: the bundled fonts (vetted for reading
 * at a distance, and the same on every computer) and, a click further, every
 * font installed on this one. Each name is drawn in its own face.
 *
 * A system font only shows where it's installed — another computer showing
 * the same library falls back to the app's sans — so the picker says so.
 */

import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  FONT_OPTIONS,
  faceStyle,
  fontLabel,
  isSystemFont,
  systemFamily,
  type DisplayLook,
  type SystemFont,
} from "@/lib/look";
import { usePlatform } from "@/components/platform";
import { cn } from "@/lib/utils";

/** Drawing hundreds of faces at once is slow: past this, search narrows. */
const MAX_SHOWN = 300;

/** Marks an open picker, so the dialog around it leaves Escape to it. */
export const FONT_PICKER_OPEN = "data-font-picker-open";

export function FontPicker({ look, onPick }: { look: DisplayLook; onPick: (font: DisplayLook["font"]) => void }) {
  const platform = usePlatform();
  const [open, setOpen] = useState(false);
  const [system, setSystem] = useState<string[] | null>(null);
  const [showSystem, setShowSystem] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Before the presentation keymap (it would end a service) and the
      // dialog (it would close): Escape closes just this.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const loadSystem = () => {
    setShowSystem(true);
    if (system === null) void (platform.listSystemFonts ?? browserFonts)().then(setSystem);
  };

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (system ?? []).filter((f) => !q || f.toLowerCase().includes(q));
  }, [system, query]);

  const pick = (font: DisplayLook["font"]) => {
    onPick(font);
    setOpen(false);
  };
  const current = look.font;
  const currentHint = isSystemFont(current)
    ? "From this computer. Other computers without it show Modern sans."
    : FONT_OPTIONS.find((o) => o.value === current)?.hint;

  return (
    <div ref={ref} className="relative" {...(open ? { [FONT_PICKER_OPEN]: "" } : {})}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Typeface: ${fontLabel(current)}`}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 rounded-md border border-border px-3 py-2 text-left hover:border-foreground/40"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm" style={faceStyle({ ...look, weight: 0 })}>
            {fontLabel(current)}
          </span>
          {currentHint && <span className="block truncate text-[11px] text-muted-foreground">{currentHint}</span>}
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Typeface"
          className="absolute inset-x-0 top-full z-30 mt-1 flex max-h-[22rem] flex-col overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-xl"
        >
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {!showSystem && FONT_OPTIONS.map((o) => (
              <Option
                key={o.value}
                selected={current === o.value}
                onSelect={() => pick(o.value)}
                faceStyle={faceStyle({ ...look, font: o.value, weight: 0 })}
                label={o.label}
                hint={o.hint}
              />
            ))}
            {isSystemFont(current) && !showSystem && (
              <Option
                selected
                onSelect={() => pick(current)}
                faceStyle={faceStyle({ ...look, weight: 0 })}
                label={systemFamily(current)}
                hint="From this computer"
              />
            )}

            {showSystem && (
              <div>
                <label className="mx-1 mb-1 flex items-center gap-2 rounded border border-border px-2">
                  <Search className="size-3.5 text-muted-foreground" />
                  <input
                    autoFocus
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search this computer's fonts"
                    aria-label="Search this computer's fonts"
                    className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none"
                  />
                </label>
                {system === null ? (
                  <p className="px-2 py-3 text-xs text-muted-foreground">Looking for fonts…</p>
                ) : system.length === 0 ? (
                  <p className="px-2 py-3 text-xs text-muted-foreground">This computer's fonts can't be listed here.</p>
                ) : (
                  <>
                    {matches.slice(0, MAX_SHOWN).map((family) => {
                      const font: SystemFont = `system:${family}`;
                      return (
                        <Option
                          key={family}
                          selected={current === font}
                          onSelect={() => pick(font)}
                          faceStyle={faceStyle({ ...look, font, weight: 0 })}
                          label={family}
                        />
                      );
                    })}
                    <p className="px-2 py-2 text-[11px] text-muted-foreground">
                      {matches.length === 0
                        ? "No font by that name."
                        : matches.length > MAX_SHOWN
                          ? `${MAX_SHOWN} of ${matches.length} — type to narrow.`
                          : `${matches.length} fonts on this computer.`}
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={showSystem ? () => setShowSystem(false) : loadSystem}
            className="border-t border-border px-3 py-2 text-left text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            {showSystem ? "Back to the app's fonts" : "Show all system fonts"}
          </button>
        </div>
      )}
    </div>
  );
}

function Option({
  selected,
  onSelect,
  faceStyle: style,
  label,
  hint,
}: {
  selected: boolean;
  onSelect: () => void;
  faceStyle: React.CSSProperties;
  label: string;
  hint?: string;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-accent",
        selected && "bg-accent/60",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm" style={style}>
          {label}
        </span>
        {hint && <span className="block truncate text-[11px] text-muted-foreground">{hint}</span>}
      </span>
      {selected && <Check className="size-3.5 shrink-0 text-primary" />}
    </button>
  );
}

/** Fonts on this computer, where the browser can list them (Chrome and Edge,
 * with the person's permission). */
async function browserFonts(): Promise<string[]> {
  const query = (window as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts;
  if (!query) return [];
  const fonts = await query().catch(() => []);
  return [...new Set(fonts.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
}
