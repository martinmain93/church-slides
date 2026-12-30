/**
 * The service-level plumbing `PresentationView` and `OperatorView` both need
 * around their own `usePresentationController` instance: applying AI/voice
 * decisions, recording bookkeeping, last-session persistence, and the global
 * keyboard shortcuts. Extracted after the two views had drifted to nearly
 * verbatim copies of ~150 lines of this — the same duplication
 * `shouldApplyDecision` was already pulled out of once, for the rest of it.
 *
 * Each view still owns its own `usePresentationController` (different
 * contexts — an immutable setlist vs. one the operator can mutate live) and
 * its own rendering; this only covers the wiring that doesn't differ between
 * them.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Moves } from "@/core/room";
import { shouldApplyDecision, useAiDecisions, useChosenAiMode, useLiveAiMode } from "@/lib/aiDecisions";
import { aiOnMode, type AIMode } from "@/lib/aiPrefs";
import {
  enterFullscreen,
  toggleFullscreen,
} from "@/lib/presentation/fullscreen";
import {
  resolveDisplayMode,
  slideAtWord,
  slideOffsets,
  trackFromMessage,
  trackWordAt,
  type DisplayMode,
  type DisplayPref,
  type FlowAnchor,
  type FlowTrack,
} from "@/lib/presentation/flow";
import type { PresentationActions } from "@/lib/presentation/hook";
import type { BlankMode } from "@/lib/presentation/state";
import {
  PRESENTATION_KEYMAP,
  matchKey,
  type PresentationAction,
} from "@/lib/presentation/keymap";
import {
  clearLastSession,
  saveLastSession,
} from "@/lib/presentation/persistence";
import {
  useRecordingSession,
  type RecordingSessionApi,
} from "@/lib/recordingClient";
import {
  heardLine,
  isSurprisingSongJump,
  JUMP_HOLD_WORDS,
  type JumpHoldApi,
} from "@/lib/presentation/jumpHold";
import { aiAnchor, aiKinds, aiMayLeave, type ItemKind } from "@/lib/serviceItems";
import { buildSetlistContent } from "@/lib/setlistContent";
import { getSharedConnection } from "@/lib/sidecarConnection";
import { steadyNow } from "@/lib/steadyNow";
import { recordUsage, ServiceTally } from "@/lib/usage";
import {
  addSetlistItem,
  getSetlist,
  markSetlistUsed,
  removeSetlistItem,
  reorderSetlist,
  type SetlistDetail,
} from "@/lib/tauri";
import type { MaybeSong, SetlistContent } from "@/types/generated";

const NO_KINDS: readonly ItemKind[] = [];

/** The way back, for one release: "old" in local storage, and an AI move from
 * before a person's lands as it did up to 0.5.6. */
export const SERVICE_RULES_KEY = "service-rules";
const oldRules = () => {
  try {
    return localStorage.getItem(SERVICE_RULES_KEY) === "old";
  } catch {
    return false;
  }
};

export interface PresentationSessionOptions {
  setlistId: string;
  /** Pre-tokenized slides for the matcher; omit for transcript-only sessions. */
  setlistContent?: SetlistContent | null;
  /** Save the service's audio + slide timeline to disk. The live AI runs
   * either way — this only decides whether a recording is kept. */
  recordingEnabled: boolean;
  itemIdx: number;
  slideIdx: number;
  jumpTo: (itemIdx: number, slideIdx: number) => void;
  /**
   * How many songs the live presentation context currently has. Used to
   * delay jumping to an imported library song until the operator view has
   * actually grown to include it — `jumpTo` clamps to the current context,
   * so firing it before the refresh lands on the last *old* song.
   */
  itemCount?: number;
  /** Persist-and-rebuild the running setlist after an off-setlist import. */
  onSetlistMutated?: (detail: SetlistDetail) => void;
  /** The saved setlist with the item that's up still in it (`keepOnScreen`). */
  keepUp?: (fresh: SetlistDetail, removed?: string) => SetlistDetail;
  /**
   * The AI mode the session starts in. Defaults to on (`aiOnMode`); the
   * operator view starts with the AI off and lets the operator switch it on.
   */
  initialAiMode?: AIMode;
  /** Slide vs continuous; `auto` follows the AI. The views pass the stored
   * preference (itself `auto` by default); omitted, the session keeps slides. */
  displayPref?: DisplayPref;
  /** The resolved slides of an item, for placing the AI's word track. */
  slidesFor?: (itemIdx: number) => { words: string[] }[] | undefined;
  /** Which view runs the service, for usage statistics. */
  screen?: "operator" | "single";
  /** Each item's kind, in order. Over a passage or text item the AI waits
   * on the next song (`serviceItems.aiAnchor`); omitted, every item is a song. */
  itemKinds?: readonly ItemKind[];
  /**
   * Single-screen view with a leader's screen: AI jumps to another song wait
   * for the leader (`jumpHold.ts`). Omitted, every AI move applies at once.
   */
  jumpHold?: JumpHoldApi;
  /** An item's title and slide count, for a held jump. */
  songFor?: (itemIdx: number) => { title: string; slideCount: number } | undefined;
  /** Another program has the projector (ProPresenter): neither the AI nor a
   * spoken request moves our slides, so they come back where they were. */
  away?: boolean;
}

export interface PresentationSessionApi {
  recording: RecordingSessionApi;
  /** The AI mode to show/reason about live — see `useLiveAiMode`. */
  liveAiMode: AIMode;
  /** The one the person chose, even while a slow computer only assists. */
  chosenAiMode: AIMode;
  displayMode: DisplayMode;
  /** What a continuous display should follow. Always set, in either mode, so
   * switching to continuous mid-song starts from the current slide. */
  flowAnchor: FlowAnchor;
  /** By song id: songs the AI may have meant instead of the one it imported. */
  maybeBySong: Record<string, MaybeSong[]>;
  /** Call as a person moves the screen, before moving it. */
  personMoved: () => void;
  /** The number of the last person's move: something they asked for that takes
   * a while goes ahead only if nobody has moved the screen since. */
  lastMove: () => number;
  /** When one was last made by hand (`steadyNow`). */
  lastMoveAt: () => number;
  /** Whether a request made out loud may still move the screen: false once a
   * hand has, after the move it was told of. */
  voiceStands: (afterMove: number | null | undefined) => boolean;
}

/**
 * Recording session + AI/voice decision application + last-session
 * persistence, all keyed off the current `(itemIdx, slideIdx)`.
 */
export function usePresentationSession(
  opts: PresentationSessionOptions,
): PresentationSessionApi {
  const {
    setlistId, setlistContent, recordingEnabled, itemIdx, slideIdx, jumpTo,
    itemCount = 0, onSetlistMutated, keepUp, initialAiMode: requestedAiMode,
    displayPref = "slide", slidesFor, screen = "single", itemKinds: shownKinds = NO_KINDS,
    jumpHold, songFor, away = false,
  } = opts;
  const awayRef = useRef(away);
  awayRef.current = away;
  const jumpHoldRef = useRef(jumpHold);
  jumpHoldRef.current = jumpHold;
  const songForRef = useRef(songFor);
  songForRef.current = songFor;
  const setlistContentRef = useRef(setlistContent);
  setlistContentRef.current = setlistContent;
  // A passage is followed like a song as it is read aloud; a text item still
  // has the AI wait on the next song (docs/done/SERVICE_ITEMS.md phase 2).
  const itemKinds = useMemo(() => aiKinds(shownKinds, true), [shownKinds]);
  const itemKindsRef = useRef(itemKinds);
  itemKindsRef.current = itemKinds;

  // Snapshot at mount — re-running the session on every render would tear
  // down and reopen the WS. `useLiveAiMode` below is what tracks a live
  // switch from Settings; this is only the value the session *starts* at.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately read once
  const initialAiMode = useMemo(() => requestedAiMode ?? aiOnMode(), []);
  const liveAiMode = useLiveAiMode(initialAiMode);
  const restartAiMode = useChosenAiMode(initialAiMode);
  const recording = useRecordingSession({
    setlistId,
    enabled: true,
    record: recordingEnabled,
    setlistContent,
    // Live, so an engine restarted mid-service comes back in the mode the
    // person chose, at the slide that's up. Only read at (re)start.
    aiMode: restartAiMode,
    position: aiAnchor(itemKinds, { itemIdx, slideIdx }) ?? { itemIdx, slideIdx },
  });
  // For the import listener below, subscribed once per setlist.
  const recordingRef = useRef(recording);
  recordingRef.current = recording;

  const [moves] = useState(() => new Moves());
  const [asBefore] = useState(oldRules);
  const lastMove = useCallback(() => (asBefore ? 0 : moves.last), [asBefore, moves]);
  const lastMoveAt = useCallback(() => (asBefore ? Number.NEGATIVE_INFINITY : moves.handAt), [asBefore, moves]);
  const voiceStands = useCallback(
    (heard: number | null | undefined) => !awayRef.current && (asBefore || moves.allowsVoice(heard, steadyNow())),
    [asBefore, moves],
  );
  /** Decided, or asked for out loud, since any newer move of a person's. */
  const stands = (source: "ai" | "voice", heard: number | null | undefined) =>
    source === "voice" ? voiceStands(heard) : !awayRef.current && (asBefore || moves.allowsAi(heard, steadyNow()));
  const standsRef = useRef(stands);
  standsRef.current = stands;
  /** Where the AI has got to in a song it added that isn't in the set yet. */
  const ahead = useRef<{ itemIdx: number; slideIdx: number } | null>(null);
  /** The last person's move when the track now followed arrived. */
  const trackMove = useRef(0);
  /** Goes up with each `personMoved`, also when they pick the slide that's up. */
  const [picks, setPicks] = useState(0);
  const reportedPicks = useRef(0);
  const pickedBy = useRef<"manual" | "voice">("manual");
  const picked = useCallback((by: "manual" | "voice") => {
    moves.person(steadyNow(), by);
    if (asBefore) return;
    pickedBy.current = by;
    jumpHoldRef.current?.drop();
    pendingImport.current = null;
    lastFlowPosition.current = null;
    setPicks((n) => n + 1);
  }, [asBefore, moves]);
  const personMoved = useCallback(() => picked("manual"), [picked]);

  const lastReportedPosition = useRef<{ itemIdx: number; slideIdx: number } | null>(null);
  //: Tracks the most recent position applied from an AI decision so the
  //: recording-notify effect below can tag it `source="ai"` (and not
  //: double-fire it as a manual override).
  const lastAiPosition = useRef<{ itemIdx: number; slideIdx: number } | null>(null);
  //: The same, for a position applied from a *spoken* request.
  const lastVoicePosition = useRef<{ itemIdx: number; slideIdx: number } | null>(
    null,
  );

  // A passage the AI is following scrolls, whatever the display setting: a
  // reader keeps reading with the next verses already in view.
  const readingNow = shownKinds[itemIdx] === "scripture" && liveAiMode === "active";
  const displayMode = readingNow ? "continuous" : resolveDisplayMode(displayPref, liveAiMode);

  useAiDecisions({
    onDecision: (decision) => {
      if (!shouldApplyDecision(decision, liveAiMode)) return;
      if (!stands(decision.source, decision.afterMove)) return;
      // In continuous mode the AI moves the column through its word track;
      // the slide engine's switches would fight it. Voice still applies —
      // it is a human asking for a place.
      if (decision.source === "ai" && displayMode === "continuous") return;
      const pos = { itemIdx: decision.itemIdx, slideIdx: decision.slideIdx };
      // A song the AI has added to its own set, still being added here or
      // waiting for the leader. Going there now would land on the last song.
      if (itemCount > 0 && pos.itemIdx >= itemCount) {
        ahead.current = pos;
        return;
      }
      if (
        decision.source === "ai" &&
        !aiMayLeave(itemKindsRef.current, positionRef.current.itemIdx, pos)
      ) {
        return;
      }
      const hold = jumpHoldRef.current;
      if (decision.source === "ai" && hold?.active()) {
        const target = songForRef.current?.(pos.itemIdx);
        if (target && heldSongJump(hold, pos.itemIdx, `item:${pos.itemIdx}`, target.title, heardWords.current, () => {
          lastAiPosition.current = pos;
          jumpToRef.current(pos.itemIdx, pos.slideIdx);
        })) {
          return;
        }
      }
      // Anything else that moves the screen replaces a jump still waiting.
      hold?.drop();
      // Claimed by its source, so the recording says what moved the screen.
      // A spoken move used to be left unclaimed and saved as "manual",
      // which hid every voice request among the operator's clicks.
      if (decision.source === "ai") lastAiPosition.current = pos;
      else {
        lastVoicePosition.current = pos;
        picked("voice");
      }
      jumpTo(decision.itemIdx, decision.slideIdx);
    },
  });

  // The leader said no to a held jump: tell the AI the screen stayed put, as
  // a hand on the keyboard would, so it re-anchors here.
  const stayHere = () => {
    const anchor = aiAnchor(itemKindsRef.current, positionRef.current);
    // Their answer, though the song on screen carries on.
    trackMove.current = moves.person(steadyNow());
    if (anchor) recordingRef.current.notifySlideChange({ ...anchor, source: "manual", move: asBefore ? undefined : moves.last });
  };
  /** Offer a jump to another song to the leader; true when it now waits. */
  const heldSongJump = (
    hold: JumpHoldApi,
    toItemIdx: number,
    key: string,
    title: string,
    heard: readonly string[],
    go: () => void,
    stop: () => void = stayHere,
    dropped?: () => void,
  ): boolean => {
    const from = positionRef.current;
    const here = songForRef.current?.(from.itemIdx);
    if (!isSurprisingSongJump(from, toItemIdx, here?.slideCount ?? 0)) return false;
    return hold.offer({ key, title, words: heardLine(heard), go, stop, dropped });
  };
  // The last few words heard, for the leader to see why a jump waits.
  const heardWords = useRef<string[]>([]);
  useEffect(() => {
    if (!jumpHold) return;
    let cancelled = false;
    let unsub = () => {};
    void getSharedConnection()
      .then((conn) => {
        if (cancelled) return;
        unsub = conn.onMessage("transcript_partial", (msg) => {
          if (!msg.is_final) return;
          const words = (msg.words ?? []).map((w) => w.text);
          heardWords.current = heardWords.current.concat(words).slice(-JUMP_HOLD_WORDS);
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unsub();
    };
  }, [jumpHold !== undefined]); // eslint-disable-line react-hooks/exhaustive-deps

  const heldSongJumpRef = useRef(heldSongJump);
  heldSongJumpRef.current = heldSongJump;

  // Someone else moved the screen while a jump waited: that move wins. The
  // AI carrying on through the song on screen doesn't count.
  useEffect(() => {
    const ai = lastAiPosition.current;
    if (ai !== null && ai.itemIdx === itemIdx && ai.slideIdx === slideIdx) return;
    jumpHoldRef.current?.drop();
  }, [itemIdx, slideIdx]);

  // Off-setlist import: persist first, jump once the context has the new item.
  const pendingImport = useRef<{ itemIdx: number; slideIdx: number; asked: number; source: "ai" | "voice" } | null>(null);
  // Bumped when an import has been persisted: a swap keeps the song count,
  // so the jump below can't wait on `itemCount` alone.
  const [importsApplied, setImportsApplied] = useState(0);
  // An AI-imported song's warm candidates, by the imported song's id: other
  // library songs that held the same lines, shown as "Maybe: ...". Live
  // only; nothing is saved.
  const [maybeBySong, setMaybeBySong] = useState<Record<string, MaybeSong[]>>({});
  const onSetlistMutatedRef = useRef(onSetlistMutated);
  onSetlistMutatedRef.current = onSetlistMutated;
  const keepUpRef = useRef(keepUp);
  keepUpRef.current = keepUp;
  const jumpToRef = useRef(jumpTo);
  jumpToRef.current = jumpTo;
  const liveAiModeRef = useRef(liveAiMode);
  liveAiModeRef.current = liveAiMode;
  const displayModeRef = useRef(displayMode);
  displayModeRef.current = displayMode;
  const slidesForRef = useRef(slidesFor);
  slidesForRef.current = slidesFor;
  const positionRef = useRef({ itemIdx, slideIdx });
  positionRef.current = { itemIdx, slideIdx };

  // --- continuous mode ---------------------------------------------------
  //
  // The column follows the AI's track while one is live, and the slide the
  // operator (or a spoken request, or an import) picked otherwise. The
  // ordinary (item, slide) position is kept in step with the track, tagged as
  // the AI's, so the operator grid, band screens and recording all still see
  // slides; a position change the track did *not* cause is someone taking
  // over, and re-anchors the column on that slide.
  const [flowAnchor, setFlowAnchor] = useState<FlowAnchor>({
    kind: "slide",
    itemIdx,
    slideIdx,
  });
  const lastFlowPosition = useRef<{ itemIdx: number; slideIdx: number } | null>(null);

  const syncSlideToTrack = (track: FlowTrack) => {
    if (awayRef.current) return;
    // Someone has moved the screen since this track came.
    if (!asBefore && trackMove.current !== moves.last) return;
    const slides = slidesForRef.current?.(track.itemIdx);
    if (!slides) return;
    const pos = {
      itemIdx: track.itemIdx,
      slideIdx: slideAtWord(slideOffsets(slides), trackWordAt(track, Date.now())),
    };
    lastFlowPosition.current = pos;
    const cur = positionRef.current;
    if (cur.itemIdx === pos.itemIdx && cur.slideIdx === pos.slideIdx) return;
    lastAiPosition.current = pos;
    jumpToRef.current(pos.itemIdx, pos.slideIdx);
  };
  const syncRef = useRef(syncSlideToTrack);
  syncRef.current = syncSlideToTrack;

  useEffect(() => {
    let cancelled = false;
    let unsub = () => {};
    void getSharedConnection().then((conn) => {
      if (cancelled) return;
      unsub = conn.onMessage("flow_position", (msg) => {
        if (displayModeRef.current !== "continuous") return;
        if (liveAiModeRef.current !== "active") return;
        if (!standsRef.current("ai", msg.after_move)) return;
        const track = trackFromMessage(msg, Date.now());
        if (!slidesForRef.current?.(track.itemIdx)) return;
        const follow = () => {
          trackMove.current = moves.last;
          setFlowAnchor({ kind: "track", track });
          syncRef.current(track);
        };
        // A track into another song is the AI jumping songs: in continuous
        // mode (the default with the AI on) this, not `slide_change`, is
        // what moves the screen, so it waits for the leader the same way.
        // A newer track for that song replaces this one, so "Go" lands
        // where the singing has got to.
        const hold = jumpHoldRef.current;
        if (hold?.active() && track.itemIdx !== positionRef.current.itemIdx) {
          const target = songForRef.current?.(track.itemIdx);
          if (target && heldSongJumpRef.current(hold, track.itemIdx, `item:${track.itemIdx}`, target.title, heardWords.current, follow)) {
            return;
          }
        }
        // Any track that goes ahead replaces a jump still waiting: back on
        // the song on screen means the AI changed its mind.
        hold?.drop();
        follow();
      });
    }).catch(() => {
      // No sidecar: nothing to follow, and the column follows the slides.
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [moves]);

  // Between updates the track keeps moving, and can carry the column onto
  // the next slide; keep the slide position in step with it.
  useEffect(() => {
    if (flowAnchor.kind !== "track") return;
    const track = flowAnchor.track;
    const id = window.setInterval(() => syncRef.current(track), 250);
    return () => window.clearInterval(id);
  }, [flowAnchor]);

  // Leaving continuous mode, or the AI stepping back, hands the column back
  // to the slides so a later switch starts where the screen is.
  useEffect(() => {
    if (displayMode === "continuous" && liveAiMode === "active") return;
    setFlowAnchor((prev) =>
      prev.kind === "slide" ? prev : { kind: "slide", ...positionRef.current },
    );
  }, [displayMode, liveAiMode]);

  useEffect(() => {
    const f = lastFlowPosition.current;
    if (f !== null && f.itemIdx === itemIdx && f.slideIdx === slideIdx) return;
    // Forget the track's last slide, or coming back to it by hand later would
    // read as the track's doing and leave the column where it was.
    lastFlowPosition.current = null;
    setFlowAnchor({ kind: "slide", itemIdx, slideIdx });
  }, [itemIdx, slideIdx, picks]);

  useEffect(() => {
    let cancelled = false;
    let unsub = () => {};
    void getSharedConnection().then((conn) => {
      if (cancelled) return;
      unsub = conn.onMessage("import_library_song", (msg) => {
        if (msg.source !== "voice" && liveAiModeRef.current !== "active") return;
        // The AI has the song in its own copy of the set already: when it
        // isn't added after all, send the real one.
        const notAdded = () =>
          void getSetlist(setlistId)
            .then((saved) => {
              if (!saved) return;
              // The view and the engine get the same list, or the engine's
              // next move is counted in another one.
              const now = keepUpRef.current?.(saved) ?? saved;
              onSetlistMutatedRef.current?.(now);
              recordingRef.current.updateSetlistContent(buildSetlistContent(now), positionRef.current.itemIdx);
            })
            .catch(() => undefined);
        if (!standsRef.current(msg.source ?? "ai", msg.after_move)) return notAdded();
        if (msg.source === "voice") moves.person(steadyNow(), "voice");
        ahead.current = null;
        const runImport = () => void (async () => {
          const asked = moves.last;
          const pending = {
            itemIdx: msg.item_idx,
            slideIdx: msg.slide_idx,
            asked: msg.item_idx,
            // `source` carries a default on the wire, so codegen types it
            // optional; fall back to the same default the Pydantic model
            // declares rather than widening this ref's type.
            source: msg.source ?? "ai",
          };
          // A swap lands where the old song is, so its jump must wait until
          // the new song is there (`importsApplied`), not just for the slot.
          if (!msg.replaces_song_id) pendingImport.current = pending;
          let replaced: string | undefined;
          try {
            const current = await getSetlist(setlistId);
            const already = current?.items.some((i) => i.song?.id === msg.song_id);
            if (!already) {
              const added = await addSetlistItem(setlistId, msg.song_id);
              // A better match for a song the AI imported a moment ago: it
              // takes that song's place rather than joining the end.
              const old = msg.replaces_song_id
                ? current?.items.find((i) => i.song?.id === msg.replaces_song_id)
                : undefined;
              if (current && old) {
                await reorderSetlist(setlistId, current.items.map((i) => (i.id === old.id ? added : i.id)));
                await removeSetlistItem(setlistId, old.id);
                replaced = old.id;
              }
            }
            setMaybeBySong((m) => {
              const next = { ...m };
              if (msg.replaces_song_id) delete next[msg.replaces_song_id];
              if (msg.maybe?.length) next[msg.song_id] = msg.maybe;
              else delete next[msg.song_id];
              return next;
            });
            const saved = await getSetlist(setlistId);
            const next = saved && (keepUpRef.current?.(saved, replaced) ?? saved);
            if (next) {
              // Someone moved the screen while it was added: it stays there.
              const going = asBefore || moves.last === asked;
              // An earlier song the AI had counted may not have been added.
              if (next.items[pending.itemIdx]?.song?.id !== msg.song_id) {
                const at = next.items.map((i) => i.song?.id).lastIndexOf(msg.song_id);
                if (at >= 0) pending.itemIdx = at;
              }
              pendingImport.current = going ? pending : null;
              onSetlistMutatedRef.current?.(next);
              setImportsApplied((n) => n + 1);
              // The sidecar appended the song to its own index, but its song
              // follower and its ear for the other songs' openings are built
              // from the setlist it's sent. Without this they never learned
              // the new song, and on it "the name of Jesus" switched the
              // screen to another song's "Jesus the name above" (2026-10-17).
              if (!already) {
                recordingRef.current.updateSetlistContent(
                  buildSetlistContent(next),
                  going ? pending.itemIdx : positionRef.current.itemIdx,
                );
              }
            }
          } catch (err) {
            console.error("import_library_song persist failed:", err);
          }
        })();
        const hold = jumpHoldRef.current;
        if (msg.source !== "voice" && hold?.active()) {
          const held = heldSongJumpRef.current(
            hold,
            msg.item_idx,
            `song:${msg.song_id}`,
            msg.title,
            (msg.query ?? "").split(/\s+/),
            runImport,
            () => {
              // Not added: the AI had already put it in its own copy of the
              // set, so send it the set as it really is.
              const content = setlistContentRef.current;
              if (content) recordingRef.current.updateSetlistContent(content, positionRef.current.itemIdx);
              stayHere();
            },
            notAdded,
          );
          if (held) return;
        }
        hold?.drop();
        runImport();
      });
    }).catch(() => {
      // No AI engine (or it isn't up): nothing will ask to import a song, and
      // presenting by hand doesn't need it.
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [setlistId, asBefore, moves]);

  useEffect(() => {
    let cancelled = false;
    let unsub = () => {};
    void getSharedConnection().then((conn) => {
      if (cancelled) return;
      unsub = conn.onMessage("import_candidates", (msg) => {
        setMaybeBySong((m) => {
          const next = { ...m };
          if (msg.maybe?.length) next[msg.song_id] = msg.maybe;
          else delete next[msg.song_id];
          return next;
        });
      });
    }).catch(() => {});
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  useEffect(() => {
    const pending = pendingImport.current;
    if (!pending) return;
    if (itemCount <= pending.itemIdx) return;
    pendingImport.current = null;
    if (ahead.current?.itemIdx === pending.asked) pending.slideIdx = ahead.current.slideIdx;
    ahead.current = null;
    if (pending.source === "ai") {
      lastAiPosition.current = { itemIdx: pending.itemIdx, slideIdx: pending.slideIdx };
    } else {
      // A spoken request is human intent that did not come from the keyboard.
      // Tagging it keeps the display log able to answer "what moved the
      // screen?", which is the first question of every live diagnosis.
      lastAiPosition.current = null;
      lastVoicePosition.current = {
        itemIdx: pending.itemIdx,
        slideIdx: pending.slideIdx,
      };
    }
    jumpToRef.current(pending.itemIdx, pending.slideIdx);
  }, [itemCount, itemIdx, importsApplied]);

  // Mark the setlist as used so it pops to the top of Recent on Home.
  useEffect(() => {
    void markSetlistUsed(setlistId).catch(() => {
      // non-fatal in browser dev mode
    });
  }, [setlistId]);

  // Persist last-session snapshot on every state change.
  useEffect(() => {
    saveLastSession({ setlistId, itemIdx, slideIdx });
  }, [setlistId, itemIdx, slideIdx]);

  // Clear the snapshot on graceful exit.
  useEffect(() => {
    return () => {
      clearLastSession();
    };
  }, []);

  // Usage statistics (sent only if the user agreed; see `usage.ts`).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one tally per service
  const tally = useMemo(() => new ServiceTally(screen), []);
  useEffect(() => {
    tally.aiMode(liveAiMode !== "off");
  }, [tally, liveAiMode]);
  useEffect(() => {
    if (displayMode === "continuous") tally.displayContinuous();
  }, [tally, displayMode]);
  useEffect(() => {
    return () => {
      const props = tally.finish();
      if (props) void recordUsage("service", props);
    };
  }, [tally]);

  // Mirror state changes to the active recording (if any). Deduplicate so
  // this only fires when the position actually changes. AI-applied
  // positions are tagged `source="ai"` so the sink records the AI as the
  // originator and the director doesn't loop the change back through
  // `following_human`.
  useEffect(() => {
    const last = lastReportedPosition.current;
    const chosen = picks !== reportedPicks.current;
    reportedPicks.current = picks;
    const changed = last === null || last.itemIdx !== itemIdx || last.slideIdx !== slideIdx;
    if (!changed && !chosen) return;
    const first = last === null;
    lastReportedPosition.current = { itemIdx, slideIdx };
    const at = (r: { itemIdx: number; slideIdx: number } | null) =>
      r !== null && r.itemIdx === itemIdx && r.slideIdx === slideIdx;
    // "manual" is the fallback, so anything not claimed by the AI or by a
    // spoken request reads as a hand on the keyboard. Claiming precisely is
    // what lets a display log answer "what moved the screen?".
    const source = chosen
      ? pickedBy.current
      : at(lastAiPosition.current)
        ? "ai"
        : at(lastVoicePosition.current)
          ? "voice"
          : "manual";
    // Moved by an edit to the set, say, with nobody having called `personMoved`.
    if (source === "manual" && !chosen && !first) moves.person(steadyNow());
    // Over a passage or text item the AI is told the next song's start, so
    // it waits there; the recording's display log therefore shows that too.
    const anchor = aiAnchor(itemKindsRef.current, { itemIdx, slideIdx });
    if (anchor) recording.notifySlideChange({ ...anchor, source, move: asBefore ? undefined : moves.last || undefined });
    // The opening slide isn't a change anyone made.
    if (changed) tally.slideShown(itemIdx, first ? null : source);
  }, [recording, itemIdx, slideIdx, picks, moves, tally, asBefore]);

  return { recording, liveAiMode, chosenAiMode: restartAiMode, displayMode, flowAnchor, maybeBySong, personMoved, lastMove, lastMoveAt, voiceStands };
}

/**
 * `actions` whose moves — next/previous slide or song, jump to a slide —
 * also lift a blank screen: an operator moving the slide means "show this".
 * For the keyboard and the slide grid only; the AI and the band leader move
 * on under a blank and leave it blank. `liftAuto` lifts the automatic blank
 * (`useAutoBlank`), which any person's move does, the leader's too.
 */
export function useLiftBlankOnMove(
  actions: PresentationActions,
  blankMode: BlankMode,
  liftAuto?: () => void,
): PresentationActions {
  const blankRef = useRef(blankMode);
  blankRef.current = blankMode;
  const liftAutoRef = useRef(liftAuto);
  liftAutoRef.current = liftAuto;
  return useMemo(() => {
    const lifting =
      <A extends unknown[]>(move: (...args: A) => void) =>
      (...args: A) => {
        const blank = blankRef.current;
        if (blank !== "none") actions.toggleBlank(blank);
        liftAutoRef.current?.();
        move(...args);
      };
    return {
      ...actions,
      nextSlide: lifting(actions.nextSlide),
      prevSlide: lifting(actions.prevSlide),
      nextSong: lifting(actions.nextSong),
      prevSong: lifting(actions.prevSong),
      jumpTo: lifting(actions.jumpTo),
    };
  }, [actions]);
}

/**
 * The global keyboard shortcuts (`PRESENTATION_KEYMAP`) both views bind to
 * `actions` the same way. `onDispatch`, if given, fires before the action
 * itself runs; it's read from a ref internally so callers don't need to
 * memoize it.
 */
export function usePresentationKeymap(
  actions: PresentationActions,
  /** Where the live slide is: the item's index, how many slides it has (Home /
   * End), and whether it's a reading (its slides start at verse numbers, so 1–9
   * would show the wrong verse). `operator`: the two-window operator screen,
   * whose own window isn't the room's, so F5 leaves full screen alone.
   * `onEnd`: what Esc does, in a one-screen service: ends it. */
  song: { itemIdx: number; slideCount: number; scripture?: boolean; operator?: boolean; onEnd?: () => void },
  onDispatch?: (action: PresentationAction) => void,
): void {
  const dispatchRef = useRef(onDispatch);
  dispatchRef.current = onDispatch;
  const songRef = useRef(song);
  songRef.current = song;

  useEffect(() => {
    function dispatch(action: PresentationAction, key: string) {
      dispatchRef.current?.(action);
      switch (action) {
        case "nextSlide":
          actions.nextSlide();
          break;
        case "prevSlide":
          actions.prevSlide();
          break;
        case "nextSong":
          actions.nextSong();
          break;
        case "prevSong":
          actions.prevSong();
          break;
        case "toggleBlankBlack":
          actions.toggleBlank("black");
          break;
        case "toggleFullscreen":
          void toggleFullscreen();
          break;
        case "firstSlideOfSong":
          // Slide 0 is the blank every song starts with live; Home goes to its first words.
          actions.jumpTo(songRef.current.itemIdx, songRef.current.slideCount > 1 ? 1 : 0);
          break;
        case "lastSlideOfSong":
          if (songRef.current.slideCount > 0) {
            actions.jumpTo(songRef.current.itemIdx, songRef.current.slideCount - 1);
          }
          break;
        case "slideNumber": {
          // A reading shows verse numbers; slide N isn't verse N. Do nothing.
          if (songRef.current.scripture) break;
          // Slide 0 is the song's lead-in blank, so "1" is its first words.
          const n = Number(key);
          if (n < songRef.current.slideCount) actions.jumpTo(songRef.current.itemIdx, n);
          break;
        }
        case "showKeys":
          // `LiveKeysHelp` listens for the same key and draws the list.
          break;
        case "enterFullscreen":
          if (!songRef.current.operator) void enterFullscreen();
          break;
        case "endService":
          songRef.current.onEnd?.();
          break;
        case "toggleDebug":
          // The AppShell-level debug panel listens for the same key combo
          // independently, so this case is a no-op here.
          break;
      }
    }

    function onKey(ev: KeyboardEvent) {
      // F5 reloads the window in WebView2 (Windows), which would end the
      // service; a clicker sends it often. Never let it through, even from a
      // field or under a dialog.
      if (ev.key === "F5") ev.preventDefault();
      // Don't hijack typing inside form fields.
      const target = ev.target;
      if (target instanceof HTMLElement) {
        if (
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable
        ) {
          return;
        }
        // Space presses a focused button or menu item; it moves the slide only when nothing else wants it.
        if (ev.key === " " && target.closest("button, a, [role='button'], [role='menuitem'], [role='option'], [role='tab'], [role='checkbox'], [role='switch']")) {
          return;
        }
      }
      // A dialog is open (a confirm, Screens, Look): its keys, not the slides'.
      if (document.querySelector('[aria-modal="true"]')) return;
      const binding = matchKey(PRESENTATION_KEYMAP, ev);
      if (!binding) return;
      ev.preventDefault();
      dispatch(binding.action, ev.key);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // `dispatchRef` is a ref, read fresh on every call, so it isn't a dependency.
  }, [actions]);
}
