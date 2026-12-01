/**
 * What the slides computer adds to the shared screens (`components/platform.tsx`):
 * the display look and its editor, Bibles on this device, song files
 * dropped in, and the AI engine's chord help, voice charting and lead-sheet
 * reading. The service builder adds its own header tools on top
 * (`SetlistBuilder.tsx`), since they start the service.
 */

import { useEffect, useState } from "react";

import { SongHistoryDialog } from "@/components/library/SongHistoryDialog";
import { useDesktopLibraryTools } from "@/components/library/desktopLibraryTools";
import { UnreadableReport } from "@/components/library/unreadableReport";
import { LiveScripturePanel } from "@/components/scripture/LiveScripturePanel";
import type { Platform, SongVoice } from "@/components/platform";
import { fetchChordSuggestions } from "@/lib/chords/chordModel";
import { readLeadSheetWithEngine } from "@/lib/chords/import/leadSheet";
import { useChordAi } from "@/lib/chords/useChordAi";
import { useVoiceChart } from "@/lib/chords/useVoiceChart";
import { changedSlideIndexes } from "@/lib/chords/voiceChart";
import { useDisplayLook, useScriptureLook } from "@/lib/displayLook";
import { FEATURES } from "@/lib/features";
import { fillMissingVerses } from "@/lib/scripture/prepared";
import { useScriptureSettings } from "@/lib/scripture/useScriptureSettings";
import { listLibraries, listSongReferences, openLink, saveSongReference } from "@/lib/tauri";
import type { ScripturePassage } from "@/types/generated";

export const desktopPlatform: Platform = {
  useLooks: () => ({ display: useDisplayLook(), scripture: useScriptureLook() }),
  BiblePanel: FEATURES.liveScripture ? BiblePanel : undefined,
  fillVerses: fillMissingVerses,
  itemLooks: true,

  openLink,
  useLibraryTools: useDesktopLibraryTools,
  UnreadableHelp: UnreadableReport,
  useLeadSheetSongs,

  useChordAi,
  useVoice: ({ enabled, read, apply, onError }): SongVoice => {
    const voice = useVoiceChart({
      enabled,
      slideEdits: FEATURES.voiceSlideEdits,
      read,
      apply: (take) => {
        const before = read();
        apply(take, changedSlideIndexes(before.body, take.body, before.chart, take.chart));
      },
      onError,
    });
    return { ...voice, slideEdits: FEATURES.voiceSlideEdits };
  },
  suggestChords: FEATURES.chordModelSuggestions
    ? (body, chart, key, slideIdx) => fetchChordSuggestions(body, chart, key, slideIdx)
    : undefined,
  readLeadSheet: readLeadSheetWithEngine,
  saveSongReference: async (reference) => {
    await saveSongReference(reference);
  },
  SongHistory: SongHistoryDialog,
  useHasSongHistory,
};

/** Songs with a lead sheet: the score follower can follow them by the music. */
function useLeadSheetSongs(reloadKey: number): ReadonlySet<string> {
  const [songs, setSongs] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let live = true;
    listSongReferences()
      .then((refs) => live && setSongs(new Set(refs.filter((r) => r.kind === "lead_sheet").map((r) => r.song_id))))
      .catch(() => live && setSongs(new Set()));
    return () => {
      live = false;
    };
  }, [reloadKey]);
  return songs;
}

/** Earlier words are kept for an organization's library (its server keeps them). */
function useHasSongHistory(): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    let live = true;
    listLibraries().then(
      (l) => live && setHas(l.find((x) => x.open)?.kind === "organization"),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return has;
}


function BiblePanel({ onAdd }: { onAdd: (passages: ScripturePassage[]) => void }) {
  const scriptureSettings = useScriptureSettings();
  return <LiveScripturePanel translation={scriptureSettings.translation} onAdd={onAdd} />;
}
