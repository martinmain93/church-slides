/**
 * The chord palette pinned under the words. The seven chords of the key are
 * the bottom row; anything else the song uses sits above its number, or
 * between two numbers. Typing in the field is how a chord joins the palette.
 */

import { useState } from "react";
import { ChevronsUp } from "lucide-react";

import type { ChordDisplayMode } from "@/components/library/SongPreview";
import { chordToNashville, isNashvilleToken, keySignatureOptions, parseChord } from "@/lib/chords/chord";
import { chordColor, type PaletteColumn } from "@/lib/chords/stampPalette";

export function ChordPaletteBar({
  popoverRef,
  inputRef,
  wordLabel,
  syllables,
  selectedSyllable,
  onSelectSyllable,
  columns,
  displayMode,
  keyName,
  customChord,
  setCustomChord,
  resolvedCustomPreview,
  onPick,
  onCommitCustom,
  onRemove,
  needsKey,
  onPickKey,
  onUseNumbers,
}: {
  popoverRef: React.RefObject<HTMLDivElement | null>;
  inputRef: React.RefObject<HTMLInputElement | null>;
  wordLabel: string;
  syllables: { text: string; chord: string | null }[];
  selectedSyllable: number;
  onSelectSyllable: (index: number) => void;
  columns: PaletteColumn[];
  displayMode: ChordDisplayMode;
  keyName: string;
  customChord: string;
  setCustomChord: (value: string) => void;
  resolvedCustomPreview: { resolved: string; nash: string } | null;
  onPick: (symbol: string) => void;
  onCommitCustom: () => void;
  onRemove: () => void;
  /** No written key yet: the palette is numbers, and a key can be chosen here. */
  needsKey?: boolean;
  onPickKey?: (key: string) => void;
  onUseNumbers?: () => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [pickingKey, setPickingKey] = useState(false);

  return (
    <div
      ref={popoverRef}
      data-testid="chord-picker-popover"
      className="sticky bottom-0 z-30 border-t border-border bg-background/95 px-3 pt-2 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] backdrop-blur-sm"
      style={{ paddingBottom: "max(0.6rem, env(safe-area-inset-bottom))" }}
    >
      {onPickKey && (
        <div className="mb-2">
          <button
            type="button"
            onClick={() => setPickingKey((v) => !v)}
            className={keyName && !needsKey ? "h-8 rounded px-2 text-sm font-semibold text-white" : "h-8 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"}
            style={keyName && !needsKey ? { backgroundColor: chordColor(keyName) } : undefined}
          >
            {keyName && !needsKey ? keyName : pickingKey ? "Close" : "Pick a key"}
          </button>
          {pickingKey && (
            <div className="mt-2 flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => { setPickingKey(false); onUseNumbers?.(); }}
                className="h-8 rounded bg-foreground/[0.05] px-2 hover:bg-foreground/[0.1] transition-colors text-sm font-medium"
              >
                Numbers
              </button>
              {keySignatureOptions(false).flatMap((opt) => [opt.major, opt.minor]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => { setPickingKey(false); onPickKey?.(key); }}
                  className="h-8 rounded px-2 text-sm font-semibold text-white"
                  style={{ backgroundColor: chordColor(key) }}
                >
                  {key}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
        <span>
          Chord on <strong className="text-foreground">“{wordLabel}”</strong>
        </span>
        <button type="button" onClick={onRemove} data-testid="chord-picker-remove" className="rounded px-1.5 py-0.5 text-destructive hover:bg-destructive/10">
          Remove
        </button>
      </div>
      {syllables.length > 1 && (
        <div data-testid="syllable-selector" className="mb-2 flex flex-wrap gap-1">
          {syllables.map((syl, index) => (
            <button
              key={index}
              type="button"
              data-testid={`syllable-chip-${index}`}
              onClick={() => onSelectSyllable(index)}
              className={`rounded px-1.5 py-0.5 font-mono text-xs ${index === selectedSyllable ? "bg-sky-500 text-white" : "bg-muted text-foreground"}`}
            >
              {syl.text}
              {syl.chord && !syl.chord.includes(" ") && syl.chord.length <= 4 ? ` ${syl.chord}` : ""}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-end gap-1 overflow-x-auto pb-1">
        {columns.map((column, index) => {
          const expanded = open === index;
          const hidden = column.alts.length > 3 && !expanded;
          const alts = hidden ? column.alts.slice(0, 3) : column.alts;
          return (
            <div key={`${column.degree ?? "x"}-${column.basic}`} className="grid shrink-0 content-end gap-1">
              {hidden && (
                <button
                  type="button"
                  aria-label={`Show all chords on ${column.degree ?? column.basic}`}
                  onClick={() => setOpen(index)}
                  className="flex h-7 items-center justify-center rounded text-muted-foreground hover:bg-muted"
                >
                  <ChevronsUp className="size-4" />
                </button>
              )}
              {expanded && (
                <button type="button" onClick={() => setOpen(null)} className="text-xs text-muted-foreground">
                  Close
                </button>
              )}
              {[...alts].reverse().map((symbol) => (
                <ChordKey key={symbol} symbol={symbol} number={numberLabel(symbol, keyName)} displayMode={displayMode} onPick={onPick} />
              ))}
              <ChordKey symbol={column.basic} number={numberLabel(column.basic, keyName)} displayMode={displayMode} onPick={onPick} prominent />
            </div>
          );
        })}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onCommitCustom();
        }}
        className="mt-1 flex flex-col gap-1"
      >
        <input
          ref={inputRef}
          type="text"
          value={customChord}
          onChange={(e) => setCustomChord(e.target.value)}
          placeholder="Type a chord, or a number like 4"
          data-testid="chord-custom-input"
          className="h-8 w-full rounded border border-transparent bg-foreground/[0.06] px-2 font-mono text-sm focus:outline-none focus:ring-1 focus:ring-ring"
        />
        {resolvedCustomPreview && resolvedCustomPreview.resolved.toLowerCase() !== customChord.trim().toLowerCase() && (
          <div data-testid="nashville-preview" className="px-1 text-xs text-sky-700 dark:text-sky-400">
            Number <strong className="font-mono">{customChord.trim()}</strong> → <strong className="font-mono">{resolvedCustomPreview.resolved}</strong>
            <span className="ml-1 font-mono text-muted-foreground">({resolvedCustomPreview.nash})</span>
          </div>
        )}
      </form>
    </div>
  );
}

function numberLabel(symbol: string, keyName: string): string {
  if (!keyName) return symbol;
  const n = isNashvilleToken(symbol) ? symbol : chordToNashville(symbol, keyName);
  const parsed = parseChord(symbol);
  if (parsed && /^[1-7]$/.test(n) && parsed.suffix) return `${n}${parsed.suffix}`;
  return n;
}

function ChordKey({
  symbol,
  number,
  displayMode,
  onPick,
  prominent = false,
}: {
  symbol: string;
  number: string;
  displayMode: ChordDisplayMode;
  onPick: (symbol: string) => void;
  prominent?: boolean;
}) {
  const primary = displayMode === "numbers" ? number : symbol;
  const secondary = displayMode === "numbers" ? symbol : number;
  const repeat = secondary.trim().toLowerCase() === primary.trim().toLowerCase();
  // A short name can carry its other spelling. A longer one keeps the name only.
  const showOther = !repeat && primary.length <= 4 && secondary.length <= 2;
  return (
    <button
      type="button"
      data-testid={`chord-quick-${symbol}`}
      onClick={() => onPick(symbol)}
      className={`flex min-w-11 items-center justify-center gap-1 whitespace-nowrap rounded px-2 text-white transition-transform active:scale-95 ${prominent ? "h-9 text-sm font-semibold" : "h-7 text-xs"}`}
      style={{ backgroundColor: chordColor(symbol) }}
    >
      <span>{primary}</span>
      {showOther && <span className="text-xs font-normal opacity-80">{secondary}</span>}
    </button>
  );
}
