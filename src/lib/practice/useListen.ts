/**
 * Listen, on the practice chart: turns the listener on and off, opens the
 * song being sung, and says where the chart should be.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { tokenize } from "@/lib/parseSong";
import type { BandSong } from "@/lib/band/protocol";
import type { FlowTrack } from "@/lib/presentation/flow";
import { PracticeListener, type ListenState, type PracticeSong } from "@/lib/practice/listener";
import { useWakeLock } from "@/lib/useWakeLock";

/** After opening a song by hand, what was heard of the last one still arrives. */
const AFTER_HAND_MS = 2_500;
/** Someone scrolling just now is reading: another song waits this long. */
const READING_MS = 5_000;

export interface Listen {
  state: ListenState;
  /** Why it turned itself off. */
  problem: string | null;
  /** The chart is keeping up; false once scrolled away from by hand. */
  following: boolean;
  /** Where the singing is in the song shown; null when that's not known. */
  track: FlowTrack | null;
  /** Words are being heard; the track stands when they aren't. */
  words: boolean;
  /** The one button: start, stop, or go back to following. */
  tap: () => void;
  onHand: () => void;
  onReached: () => void;
}

export function practiceSongs(songs: BandSong[]): PracticeSong[] {
  return songs.map((s) => ({
    title: s.title,
    slides: s.slides.map((x) => tokenize(x.lyrics)),
    sections: s.slides.map((x) => `${x.section.type}:${x.section.number}`),
  }));
}

export function useListen({
  songs,
  songIdx,
  onSong,
  address,
}: {
  songs: BandSong[];
  songIdx: number;
  /** Another song of the set is being sung. */
  onSong: (songIdx: number) => void;
  /** Where to connect; absent: this organization has no listening. */
  address?: () => Promise<string>;
}): Listen {
  const [state, setState] = useState<ListenState>("off");
  const [problem, setProblem] = useState<string | null>(null);
  const [track, setTrack] = useState<FlowTrack | null>(null);
  const [heardWords, setHeardWords] = useState(false);
  const [following, setFollowing] = useState(true);
  const listener = useRef<PracticeListener | null>(null);
  /** The song the listener thinks is open. */
  const heardIn = useRef(songIdx);
  const byHandAt = useRef(0);
  const readAt = useRef(0);
  const latest = useRef({ songIdx, onSong });
  latest.current = { songIdx, onSong };

  useWakeLock(state !== "off");

  // A key tried or a chart fixed changes no words: only those begin it again.
  const words = useMemo(() => JSON.stringify(practiceSongs(songs)), [songs]);
  const sent = useRef(words);
  useEffect(() => {
    if (!listener.current || sent.current === words) return;
    // The service or song was deleted: nothing left to follow, or to stop it with.
    if (words === "[]") return listener.current.stop();
    sent.current = words;
    heardIn.current = latest.current.songIdx;
    listener.current.replace(JSON.parse(words) as PracticeSong[], Math.max(0, latest.current.songIdx));
  }, [words]);

  // Another song opened by hand: start hearing it from there.
  useEffect(() => {
    if (songIdx < 0 || songIdx === heardIn.current) return;
    heardIn.current = songIdx;
    if (!listener.current) return;
    byHandAt.current = Date.now();
    setTrack(null);
    setFollowing(true);
    listener.current.here(songIdx, 0);
  }, [songIdx]);

  // Leaving the chart turns it off.
  useEffect(
    () => () => {
      listener.current?.stop();
      listener.current = null;
    },
    [],
  );

  const onTrack = useCallback((t: FlowTrack | null) => {
    if (t && t.itemIdx !== latest.current.songIdx) {
      const now = Date.now();
      if (now - byHandAt.current < AFTER_HAND_MS || now - readAt.current < READING_MS) return;
      heardIn.current = t.itemIdx;
      setFollowing(true);
      latest.current.onSong(t.itemIdx);
    }
    setTrack(t);
  }, []);

  const tap = () => {
    if (listener.current) {
      if (!following) {
        readAt.current = 0;
        return setFollowing(true);
      }
      listener.current.stop();
      return;
    }
    if (!address) return;
    setProblem(null);
    setFollowing(true);
    sent.current = words;
    heardIn.current = songIdx;
    const l = new PracticeListener({
      address,
      songs: JSON.parse(words) as PracticeSong[],
      at: [Math.max(0, songIdx), 0],
      onTrack,
      onWords: setHeardWords,
      onState: (s, why) => {
        if (s === "off" && listener.current === l) listener.current = null;
        setState(s);
        setProblem(why);
      },
    });
    listener.current = l;
    void l.start();
  };

  const onHand = useCallback(() => {
    readAt.current = Date.now();
    setFollowing(false);
  }, []);
  const onReached = useCallback(() => setFollowing(true), []);

  return { state, problem, following, track: track?.itemIdx === songIdx ? track : null, words: heardWords, tap, onHand, onReached };
}
