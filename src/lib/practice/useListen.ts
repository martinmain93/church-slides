/**
 * Listen, on the practice chart: turns the listener on and off, opens the
 * song being sung, and says where the chart should be.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { tokenize } from "@/lib/parseSong";
import type { BandSong } from "@/lib/band/protocol";
import type { FlowTrack } from "@/lib/presentation/flow";
import { chordCounts } from "@/lib/chords/chart";
import { slideInView } from "@/lib/practice/useGlide";
import { PracticeListener, type HeardKey, type ListenState, type PracticeSong } from "@/lib/practice/listener";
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
  /** The key the song shown is being played in: semitones up from its chart,
   * 0 to 11. Null until it's sure. */
  playedShift: number | null;
  /** This practice is being recorded: only for the people who build this. */
  recorded: boolean;
  /** What the page did, for one that is. */
  log: (event: object) => void;
  /** The one button: start, stop, or go back to following. */
  tap: () => void;
  onHand: () => void;
  onReached: () => void;
  /** Back to following, and never off: `tap` when it's not following. */
  onFollow: () => void;
}

export function practiceSongs(songs: BandSong[]): PracticeSong[] {
  return songs.map((s) => ({
    title: s.title,
    slides: s.slides.map((x) => tokenize(x.lyrics)),
    sections: s.slides.map((x) => `${x.section.type}:${x.section.number}`),
    ...(s.chart ? { chords: chordCounts(s.chart) } : {}),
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
  /** By song, for as long as it listens: the key heard, and the one shown then. */
  const [heardKeys, setHeardKeys] = useState<Record<string, { shift: number; shown: number; chords?: string }>>({});
  const [following, setFollowing] = useState(true);
  const [recorded, setRecorded] = useState(false);
  const listener = useRef<PracticeListener | null>(null);
  /** The song the listener thinks is open. */
  const heardIn = useRef(songIdx);
  const byHandAt = useRef(0);
  const readAt = useRef(0);
  const reachedAt = useRef(0);
  const latest = useRef({ songs, songIdx, onSong, following });
  latest.current = { songs, songIdx, onSong, following };

  useWakeLock(state !== "off");

  // A key tried changes nothing it was sent. Words fixed begin it again; chords
  // fixed wait for the next start, as each start costs practice time.
  const now = useMemo(() => {
    const all = practiceSongs(songs);
    return { all, words: JSON.stringify(all.map((s) => ({ ...s, chords: undefined }))), chords: all.map((s) => s.chords?.join()) };
  }, [songs]);
  const { words } = now;
  const sent = useRef(now);
  useEffect(() => {
    if (!listener.current || sent.current.words === words) return;
    // The service or song was deleted: nothing left to follow, or to stop it with.
    if (words === "[]") return listener.current.stop();
    sent.current = now;
    heardIn.current = latest.current.songIdx;
    listener.current.replace(now.all, Math.max(0, latest.current.songIdx));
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
      if (!latest.current.following) reachedAt.current = now;
      setFollowing(true);
      latest.current.onSong(t.itemIdx);
    }
    setTrack(t);
  }, []);

  const onKey = useCallback(({ item, shift }: HeardKey) => {
    const song = latest.current.songs[item];
    if (!song) return;
    setHeardKeys((all) => {
      const before = all[song.itemId];
      // A little up from the key heard is the song's own lift into its last
      // chorus, which the chart may write out: not another key, unless it's a
      // return to the one on the page.
      const lift = before && [1, 2, 3].includes((shift - before.shift + 12) % 12);
      if (lift && (shift - song.transpose) % 12 !== 0) return all;
      return { ...all, [song.itemId]: { shift, shown: song.transpose, chords: sent.current.chords[item] } };
    });
  }, []);

  const log = useCallback((event: object) => listener.current?.log(event), []);

  const tap = () => {
    if (listener.current) {
      log({ type: "tap", following });
      if (!following) {
        readAt.current = 0;
        return setFollowing(true);
      }
      // "Follow" became "Listening" under the finger: that tap didn't mean stop.
      if (Date.now() - reachedAt.current < 1000) return;
      listener.current.stop();
      return;
    }
    if (!address) return;
    setProblem(null);
    setFollowing(true);
    setHeardKeys({});
    sent.current = now;
    heardIn.current = songIdx;
    const l = new PracticeListener({
      address,
      songs: now.all,
      // Turned on part-way down, it's from there they'll sing.
      at: [Math.max(0, songIdx), slideInView()],
      onTrack,
      onWords: setHeardWords,
      onKey,
      onRecorded: () => setRecorded(true),
      onState: (s, why) => {
        if (s !== "listening") setRecorded(false);
        if (s === "off" && listener.current === l) listener.current = null;
        setState(s);
        setProblem(why);
      },
    });
    listener.current = l;
    void l.start();
  };

  const onHand = useCallback(() => {
    // Said once for each scroll, not for every step of it.
    if (Date.now() - readAt.current > 1000) log({ type: "hand" });
    readAt.current = Date.now();
    setFollowing(false);
  }, []);
  const onReached = useCallback(() => {
    if (latest.current.following) return;
    log({ type: "reached" });
    reachedAt.current = Date.now();
    setFollowing(true);
  }, []);

  const onFollow = () => {
    if (!latest.current.following) tap();
  };

  const song = songs[songIdx];
  const heard = song && state !== "off" ? heardKeys[song.itemId] : undefined;
  // Once another key is picked, or the chart fixed, what was heard before says nothing.
  const playedShift = heard && heard.shown === song!.transpose && heard.chords === now.chords[songIdx] ? heard.shift : null;

  return { state, problem, following, track: track?.itemIdx === songIdx ? track : null, words: heardWords, playedShift, recorded, log, tap, onHand, onReached, onFollow };
}
