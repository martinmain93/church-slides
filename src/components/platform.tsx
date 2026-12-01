/**
 * What a screen can do beyond the library, given by the platform it runs
 * on. The shared screens (`ServiceBuilder`, `SongEditor`) run in a browser
 * too; the desktop hands them the parts that need the slides computer —
 * presenting, band screens, Bibles on this device, song files, the look
 * editor, the AI engine — through `PlatformProvider` (see
 * `desktopPlatform.tsx`). Without them the screens still plan a service and
 * edit a song, chords included.
 *
 * The `use…` members are hooks: the screens call them on every render, so a
 * platform's set must not change while it's mounted.
 */

import { createContext, useContext, useEffect, useState, type ComponentType, type HTMLAttributes, type ReactNode } from "react";

import type { NewSongReference, SetlistDetail } from "@/core/library";
import type { ChordChart } from "@/lib/chords/chart";
import type { ImportFileResult, LeadSheetCheck } from "@/lib/chords/import/types";
import type { SongSuggestion } from "@/lib/chords/suggestions";
import type { DisplayLook } from "@/lib/look";
import { DEFAULT_LOOK } from "@/lib/look";
import type { ScripturePassage } from "@/types/generated";
import { useLibrary, useLibraryVersion } from "@/library/context";

export interface Looks {
  display: DisplayLook;
  /** Scripture's own look, or null when it wears the usual one. */
  scripture: DisplayLook | null;
}

export interface ServiceTools {
  /** Buttons in the header, before the ⋯ menu. */
  actions?: ReactNode;
  /** Entries at the top of the ⋯ menu. */
  menuItems?: ReactNode;
  /** Anything else the tools show (their panels and dialogs). */
  extra?: ReactNode;
}

/** The library's ways to bring songs in (and back them up). */
export interface LibraryTools {
  /** Buttons in the library's header. */
  actions?: ReactNode;
  /** Entries in its ⋯ menu. */
  menuItems?: ReactNode;
  /** Buttons offered when the library is empty. */
  emptyActions?: ReactNode;
  /** Files dropped on the library. */
  dropProps?: HTMLAttributes<HTMLDivElement>;
  /** Their dialogs and progress. */
  extra?: ReactNode;
}

/** A chord change said out loud, ready to apply. */
export interface VoiceTake {
  transcript: string;
  body: string;
  chordText: string;
  chart: ChordChart | null;
}

/** Charting a song by voice ("the verses are 1 4 5 1"). */
export interface SongVoice {
  phase: "idle" | "recording" | "working";
  /** Get the microphone ready (on pointer down, before the click). */
  warm: () => void;
  toggle: () => Promise<void>;
  reset: () => void;
  /** Forget the last take (it was undone). */
  dropLastTurn: () => void;
  /** Whether a take may rename, split or move slides as well as chords. */
  slideEdits: boolean;
}

export interface Platform {
  // --- Looks (every screen) ---
  /** The looks the slides are drawn in, live. Without it: the library's. */
  useLooks?: () => Looks;

  // --- The service builder ---
  /** Give one item its own look (Style). The presenting computer's, for now. */
  itemLooks?: boolean;
  /** The platform's own header buttons and menu entries. */
  useTools?: (service: { setlistId: string; name: string; itemCount: number }) => ServiceTools;
  /** Find passages in the Bibles on this device. Without it a passage is
   * added by its reference, and the slides computer fills in the verses. */
  BiblePanel?: ComponentType<{ onAdd: (passages: ScripturePassage[]) => void }>;
  /** Fill in the text of passages added by reference only; true when any changed. */
  fillVerses?: (service: SetlistDetail) => Promise<boolean>;

  // --- Anywhere ---
  /** Open a web page in the person's browser (the desktop has no tabs). */
  openLink?: (url: string) => Promise<void>;

  // --- The library ---
  /** Importing and exporting songs. */
  useLibraryTools?: (o: { onImported: (songIds?: string[]) => void }) => LibraryTools;
  /** More help with files the import couldn't read. */
  UnreadableHelp?: ComponentType<{ failed: ImportFileResult[] }>;
  /** Songs with a lead sheet (the AI can follow them by the music). */
  useLeadSheetSongs?: (reloadKey: number) => ReadonlySet<string>;

  // --- The song editor ---
  /** Whether chord AI is on (an AI key saved, AI switched on). */
  useChordAi?: () => boolean;
  /** Charting by voice. Called with `enabled: false` when chord AI is off. */
  useVoice?: (o: {
    enabled: boolean;
    read: () => { body: string; chart: ChordChart | null };
    /** `touched`: the slides the take changed, to light up. */
    apply: (take: VoiceTake, touched: number[]) => void;
    onError: (message: string) => void;
  }) => SongVoice;
  /** The chord the AI expects next, after one was placed. */
  suggestChords?: (body: string, chart: ChordChart | null, key: string | null, slideIdx: number) => Promise<SongSuggestion[]>;
  /** Whether a PDF is a lead sheet (notation), read by the AI engine.
   * Without it every PDF is read as a chord chart. */
  readLeadSheet?: (fileName: string, bytes: Uint8Array) => Promise<LeadSheetCheck>;
  /** Keep a lead sheet with its song. */
  saveSongReference?: (reference: NewSongReference) => Promise<void>;
  /** Earlier words of a song, kept by the organization's server. */
  SongHistory?: ComponentType<{ songId: string; onClose: () => void; onRestore: (words: string) => void }>;
  /** Whether earlier words are kept for this library. */
  useHasSongHistory?: () => boolean;
}

const PlatformContext = createContext<Platform>({});

export function PlatformProvider({ platform, children }: { platform: Platform; children: ReactNode }) {
  return <PlatformContext.Provider value={platform}>{children}</PlatformContext.Provider>;
}

export function usePlatform(): Platform {
  return useContext(PlatformContext);
}

/** The looks the slides are drawn in: the platform's live ones, else the library's. */
export function useLooks(): Looks {
  const platform = usePlatform();
  return (platform.useLooks ?? useLibraryLooks)();
}

function useLibraryLooks(): Looks {
  const library = useLibrary();
  const [looks, setLooks] = useState<Looks>({ display: DEFAULT_LOOK, scripture: null });
  const version = useLibraryVersion();
  useEffect(() => {
    let live = true;
    Promise.all([library.getLook(), library.getScriptureLook()])
      .then(([display, scripture]) => live && setLooks({ display, scripture }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [library, version]);
  return looks;
}

const NO_VOICE: SongVoice = {
  phase: "idle",
  warm: () => undefined,
  toggle: async () => undefined,
  reset: () => undefined,
  dropLastTurn: () => undefined,
  slideEdits: false,
};

/** Without a platform voice there's no Voice button. */
export function noVoice(): SongVoice {
  return NO_VOICE;
}
