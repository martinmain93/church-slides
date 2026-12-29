/**
 * The song editor's keys (docs/done/SONG_KEYS.md): the key its chords are
 * written in (a label; no chord moves), a separate "Transpose…", and, for a
 * saved song, where it's been played and its keys that work.
 */

import { useCallback, useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";

import { KeyBadge } from "@/components/KeyBadge";
import { isMinorKey, KeyPopover, KeyRangeChoices, PlayedInLine, WrittenKeyChoices } from "@/components/KeyPicker";
import type { SongKeys } from "@/core/songKeys";
import { useLibrary, useLibraryVersion } from "@/library/context";
import { InfoTip } from "@/components/ui/InfoTip";
import { useToast } from "@/lib/toast";

/** "Chords written in G": relabels the chart. */
export function WrittenKeyButton({ value, onChange }: { value: string | null; onChange: (key: string | null) => void }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const close = useCallback(() => setAnchor(null), []);
  return (
    <>
      <span className="text-muted-foreground">Chords written in</span>
      <button
        type="button"
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect())}
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        aria-label={value ? `Chords written in ${value}: change` : "Chords written in: choose a key"}
        data-testid="chart-key"
        title="The key the chords are written in. Changing it moves no chords; use Transpose for that."
        className="inline-flex h-7 items-center gap-1.5 rounded border border-input bg-background px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {value ? <KeyBadge songKey={value} className="size-6 text-xs" /> : <span className="px-1 text-muted-foreground">Key</span>}
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </button>
      {anchor && (
        <KeyPopover anchor={anchor} onClose={close} label="Chords written in" width={272}>
          <WrittenKeyChoices
            value={value}
            onChange={(k) => {
              close();
              onChange(k);
            }}
          />
        </KeyPopover>
      )}
    </>
  );
}

/** "Transpose…": moves every chord to the key picked. */
export function TransposeButton({ from, onTranspose }: { from: string; onTranspose: (key: string) => void }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const close = useCallback(() => setAnchor(null), []);
  return (
    <>
      <button
        type="button"
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect())}
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        data-testid="transpose-to"
        className="h-6 rounded px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        title="Move every chord to another key"
      >
        Transpose…
      </button>
      {anchor && (
        <KeyPopover anchor={anchor} onClose={close} label="Transpose chords to" width={272}>
          <WrittenKeyChoices
            title="Transpose chords to"
            clearable={false}
            value={from}
            onChange={(k) => {
              close();
              if (k) onTranspose(k);
            }}
          />
        </KeyPopover>
      )}
    </>
  );
}

/** Under the title of a saved song: "Played in G ×6 · A ×2 · last 7 Dec",
 * and its keys that work (hidden behind "Add keys that work" until set). */
export function SongKeysLine({ songId, writtenKey, canEdit }: { songId: string; writtenKey: string | null; canEdit: boolean }) {
  const library = useLibrary();
  const toast = useToast();
  const version = useLibraryVersion();
  const [keys, setKeys] = useState<SongKeys | null>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const close = useCallback(() => setAnchor(null), []);
  useEffect(() => {
    let live = true;
    library.getSongKeys(songId).then((k) => live && setKeys(k), () => undefined);
    return () => {
      live = false;
    };
  }, [library, songId, version]);
  if (!keys) return null;
  const range = keys.key_range;
  if (keys.played.length === 0 && !range && !canEdit) return null;
  const minor = isMinorKey(keys.usual_key ?? writtenKey);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-1.5 text-xs sm:px-6" data-testid="song-keys">
      <PlayedInLine played={keys.played} />
      {(range || canEdit) && (
        <button
          type="button"
          disabled={!canEdit}
          onClick={(e) => setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect())}
          aria-haspopup="dialog"
          aria-expanded={anchor !== null}
          data-testid="key-range"
          title="The keys this song works in for the people who lead it. Other keys stay pickable."
          className="rounded px-1 text-muted-foreground transition-colors enabled:hover:bg-accent/40 enabled:hover:text-foreground"
        >
          {range ? (
            <>
              Keys that work <span className="font-medium text-foreground">{range.replace("-", "–")}</span>
            </>
          ) : (
            "Add keys that work"
          )}
        </button>
      )}
      {canEdit && (
        <InfoTip label="About keys that work" className="-ml-2">
          The keys that suit the people who lead this song. You can still pick any other key.
        </InfoTip>
      )}
      {anchor && (
        <KeyPopover anchor={anchor} onClose={close} label="Keys that work">
          <KeyRangeChoices
            value={range}
            minor={minor}
            onChange={(r) => {
              close();
              setKeys({ ...keys, key_range: r });
              library.setSongKeyRange(songId, r).catch((err: unknown) => {
                setKeys(keys);
                toast.error(err instanceof Error ? err.message : "Couldn't save the keys that work.");
              });
            }}
          />
        </KeyPopover>
      )}
    </div>
  );
}
