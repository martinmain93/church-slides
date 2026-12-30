/**
 * The band screen: what a musician sees on their phone or tablet.
 *
 * Served by the desktop app's band server to any browser on the church
 * network (`/band`), and with leader controls at `/leader`. It follows the
 * operator: the current song's arrangement, chords over lyrics, the slide on
 * screen highlighted and kept in view. The leader can also tap a slide to put
 * it on the projector, and blank the projector — enough to run a service with
 * nobody at the laptop.
 *
 * Everything a musician changes here (text size, chords on/off, capo) is
 * theirs alone and stays on the device. The song, position and key are shared
 * and come from the operator.
 */

import { JumpHoldBar } from "@/components/band/JumpHoldBar";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  bandInviteUrl,
  hostedLink,
  safeLanUrl,
  type MemberSource,
  useBandConnection,
  type BandConnection,
  type ConnectionStatus,
} from "@/lib/band/useBandConnection";
import type { BandSong, Beside as BesideWhat } from "@/lib/band/protocol";
import { LibrarySheet, openAndFocus, SetSheet } from "@/components/band/LeaderSheets";
import { BandChartView } from "@/components/band/BandChartView";

export { keyChoices } from "@/components/band/ChartControls";

// Windows on the operator's computer share one browser storage, so each keeps
// its own prefs under its label — two team members on two monitors can have
// different capos.
const PREFS_KEY = localBandWindowLabel() ? `band_screen_prefs:${localBandWindowLabel()}` : "band_screen_prefs";
import { QrCode } from "@/components/band/QrCode";
import { localBandWindowLabel, toggleOwnFullscreen } from "@/lib/band/localWindow";
import { useWakeLock } from "@/lib/useWakeLock";

// --- role & PIN -----------------------------------------------------------------

const PIN_KEY = "band_leader_pin";

function initialRole(): "band" | "leader" {
  const params = new URLSearchParams(window.location.search);
  // "/leader" on the slides computer's server, "/r/<room>/leader" on the online relay.
  return /(^|\/)leader$/.test(window.location.pathname) || params.get("window") === "leader" ? "leader" : "band";
}

function initialPin(): string | null {
  const fromUrl = new URLSearchParams(window.location.search).get("pin");
  if (fromUrl) {
    try {
      localStorage.setItem(PIN_KEY, fromUrl);
    } catch {
      /* ignore */
    }
    return fromUrl;
  }
  try {
    return localStorage.getItem(PIN_KEY);
  } catch {
    return null;
  }
}

// --- view -------------------------------------------------------------------------

/** How long the hosted room can be out of reach before offering the church's network. */
const FALLBACK_AFTER_MS = 10_000;

/**
 * Between the hosted room and the slides computer's own band server.
 *
 * A page from the website (https) can't open a socket to the slides
 * computer on the church's network (http): browsers block that. So when the
 * hosted room is out of reach, offer to *go* to the slides computer's band
 * page, remembering the way back; that page comes straight back here as soon
 * as the slides computer says the hosted room is reachable again.
 */
function NetworkFallback({ conn, hosted }: { conn: BandConnection; hosted: boolean }) {
  const [offer, setOffer] = useState(false);
  const { status, lanUrl, hostedLive, unanswered } = conn;

  useEffect(() => {
    if (!hosted || status === "live" || !lanUrl) {
      setOffer(false);
      return;
    }
    const t = setTimeout(() => setOffer(true), FALLBACK_AFTER_MS);
    return () => clearTimeout(t);
  }, [hosted, status, lanUrl]);

  const back = useMemo(() => (hosted ? null : new URLSearchParams(window.location.hash.slice(1)).get("back")), [hosted]);
  useEffect(() => {
    if (back && hostedLive && /^https:\/\//.test(back)) window.location.replace(back);
  }, [back, hostedLive]);

  if (!offer || !lanUrl) return null;
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border bg-muted px-4 py-2 text-sm">
      <span>Can&apos;t reach the {unanswered ? "slides computer" : "internet"}. On the church&apos;s Wi-Fi?</span>
      <button
        type="button"
        className="shrink-0 rounded-md bg-foreground/[0.05] px-3 py-1 hover:bg-foreground/[0.1] transition-colors"
        onClick={() => {
          const safe = safeLanUrl(lanUrl);
          if (safe) window.location.href = `${safe.split("#")[0]}#back=${encodeURIComponent(window.location.href)}`;
        }}
      >
        Connect directly
      </button>
    </div>
  );
}

/** Signed in on the website's band page instead of opening a band link. */
export interface MemberView {
  source: MemberSource;
  orgName: string;
  onSignOut: () => void;
  /** The web app: back to practising the service. */
  onLeave?: () => void;
  /** Where this device's reading settings are kept: the web app's, so a
   * capo set while practising is still on when following live. */
  prefsKey?: string;
}

export function BandView({ member, className }: { member?: MemberView; className?: string } = {}) {
  // A hosted band link, or a signed-in member: the room says whether this
  // device gets leader controls.
  const hosted = useMemo(() => member !== undefined || hostedLink() !== null, [member]);
  const requestedRole = useMemo(initialRole, []);
  const [pin, setPin] = useState<string | null>(() => (!hosted && requestedRole === "leader" ? initialPin() : null));
  const [tried, setTried] = useState(false);
  const conn = useBandConnection(hosted ? "leader" : requestedRole, pin, member?.source);
  const role: "band" | "leader" = hosted ? (conn.isLeader ? "leader" : "band") : requestedRole;
  const [sheet, setSheet] = useState<"set" | "library" | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const wakeLock = useWakeLock();

  // A band screen window on the operator's computer is a display nobody sits
  // at: F toggles fullscreen, and the pointer hides itself when it stops on
  // the screen after the operator drags or clicks something there.
  useEffect(() => {
    if (!localBandWindowLabel()) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      void toggleOwnFullscreen();
    };
    let idle: ReturnType<typeof setTimeout> | undefined;
    const onMove = () => {
      document.documentElement.classList.remove("cursor-hidden");
      clearTimeout(idle);
      idle = setTimeout(() => document.documentElement.classList.add("cursor-hidden"), 2500);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousemove", onMove);
    onMove();
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousemove", onMove);
      clearTimeout(idle);
    };
  }, []);

  // Fetch the library as soon as the leader is in, so search is instant when
  // they need it mid-service.
  const { isLeader, library, requestLibrary } = conn;
  useEffect(() => {
    if (isLeader && !library) requestLibrary();
  }, [isLeader, library, requestLibrary]);

  // The library stays open on a song until it's in: that's where to tap again.
  const { adding } = conn;
  const wasAdding = useRef(false);
  useEffect(() => {
    if (wasAdding.current && adding === null) setSheet((s) => (s === "library" ? null : s));
    wasAdding.current = adding !== null && !adding.failed;
  }, [adding]);

  const { setlist, position } = conn;
  const song: BandSong | undefined =
    setlist && position
      ? setlist.songs.find((s) => s.itemId === position.itemId) ?? setlist.songs[position.itemIdx]
      : undefined;
  const songIdx = song && setlist ? setlist.songs.indexOf(song) : -1;
  const midSong = Boolean(song && position && position.slideIdx > 0 && position.slideIdx < song.slides.length - 1);
  const inSet = useMemo(() => new Map((setlist?.songs ?? []).map((s) => [s.songId, s.itemId])), [setlist]);
  const leaderReady = role === "leader" && conn.isLeader && setlist !== null;

  useEffect(() => {
    document.title = song ? `${song.title} — Band` : "Band screen";
  }, [song]);

  if (conn.linkRemoved) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2 bg-background p-6 text-center text-foreground ${className ?? "h-screen supports-[height:100dvh]:h-[100dvh]"}`}
      >
        {member ? (
          <>
            <p className="text-lg font-medium">You can&apos;t follow {member.orgName} any more</p>
            <p className="text-sm text-muted-foreground">You were signed out, or you&apos;re no longer in this organization.</p>
            {/* In the web app, practice is still there; signing in again is
                its own business (and signing out would clear the library). */}
            {member.onLeave ? (
              <button type="button" className="mt-2 min-h-11 rounded-md bg-foreground/[0.05] px-3 text-sm hover:bg-foreground/[0.1] transition-colors" onClick={member.onLeave}>
                Back to practice
              </button>
            ) : (
              <button type="button" className="mt-2 rounded-md bg-foreground/[0.05] px-3 py-1.5 hover:bg-foreground/[0.1] transition-colors text-sm" onClick={member.onSignOut}>
                Sign in again
              </button>
            )}
          </>
        ) : (
          <>
            <p className="text-lg font-medium">This band link no longer works</p>
            <p className="text-sm text-muted-foreground">Ask whoever runs the slides for a new one.</p>
          </>
        )}
      </div>
    );
  }

  const notAdded = adding?.failed && sheet !== "library" ? library?.find((s) => s.id === adding.songId)?.title : undefined;
  const itsProjector = position?.beside === "following" || position?.beside === "moving-its";
  const blanked = position?.blankMode !== undefined && position.blankMode !== "none";
  const waiting = conn.idle || !setlist || !(song && position);
  return (
    <BandChartView
      songs={setlist?.songs ?? []}
      songIdx={songIdx}
      slideIdx={position?.slideIdx ?? 0}
      prefsKey={member?.prefsKey ?? PREFS_KEY}
      status={conn.status}
      blanked={blanked}
      onBlank={leaderReady && (!itsProjector || blanked) ? (on) => conn.send({ kind: "set_blank", on }) : undefined}
      blanking={leaderReady && conn.blanking !== null}
      onTranspose={
        leaderReady && song ? (semitones) => conn.send({ kind: "set_transpose", itemId: song.itemId, semitones }) : undefined
      }
      keyNote={leaderReady ? undefined : "set by the worship leader"}
      onPickSlide={leaderReady && song ? (slideIdx) => conn.send({ kind: "go_to_slide", itemId: song.itemId, slideIdx }) : undefined}
      picked={leaderReady ? conn.picked : null}
      strip={
        role === "leader" && conn.isLeader && setlist
          ? { onGo: (itemId) => conn.send({ kind: "go_to_song", itemId }), onAsk: conn.dismissTapFailed, failed: conn.tapsFailed.length > 0, confirmMidSong: true, onAllSongs: () => setSheet("set") }
          : undefined
      }
      className={className}
      leader={role === "leader"}
      notice={<NetworkFallback conn={conn} hosted={hosted} />}
      above={
        <>
        {leaderReady && position?.beside && <Beside what={position.beside} />}
        {member?.onLeave && (
            <div className="flex items-center justify-between gap-3 border-b border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm">
              <span className="font-medium">Following the service live</span>
              <button type="button" className="rounded-md bg-foreground/[0.05] px-3 py-1.5 hover:bg-foreground/[0.1] transition-colors [@media(pointer:coarse)]:min-h-11" onClick={member.onLeave}>
                Back to practice
              </button>
            </div>
        )}
        </>
      }
      afterHeader={
        <>
          {leaderReady && sheet === "set" && (
            <SetSheet
              songs={setlist.songs}
              setName={setlist.name}
              currentIdx={songIdx}
              midSong={midSong}
              canAddSongs={setlist.canAddSongs}
              onGo={(itemId) => conn.send({ kind: "go_to_song", itemId })}
              onOpenLibrary={() => {
                requestLibrary(); // refresh in the background; the cached copy shows now
                openAndFocus(() => setSheet("library"), searchRef);
              }}
              onClose={() => setSheet(null)}
            />
          )}
          {leaderReady && sheet === "library" && (
            <LibrarySheet
              library={library}
              current={song}
              inSet={inSet}
              midSong={midSong}
              adding={adding}
              reachable={conn.status === "live"}
              inputRef={searchRef}
              onAdd={(songId, when, key) => {
                conn.send(key ? { kind: "add_song", songId, when, key } : { kind: "add_song", songId, when });
                // One too old to answer: nothing to wait for.
                if (setlist.service === undefined) setSheet(null);
              }}
              onGoExisting={(itemId) => {
                conn.send({ kind: "go_to_song", itemId });
                setSheet(null);
              }}
              onBack={() => setSheet("set")}
              onClose={() => setSheet(null)}
            />
          )}
        </>
      }
      settingsExtra={<SettingsExtras wakeLock={wakeLock} role={role} isLeader={conn.isLeader} hosted={hosted} member={member} />}
      beforeStrip={
        (role === "leader" &&
        !conn.isLeader &&
        // One that's on its way to being checked isn't asked for again.
        (!pin || conn.pinRejected) && (
          <PinPrompt
            rejected={conn.pinRejected}
            tooManyTries={conn.tooManyTries}
            onSubmit={(p) => {
              try {
                localStorage.setItem(PIN_KEY, p);
              } catch {
                /* ignore */
              }
              setPin(p);
              setTried(true);
            }}
          />
        )) ||
        (role === "leader" && !conn.isLeader && tried && <p className="border-b border-border px-4 py-2 text-sm">Checking the PIN…</p>)
      }
      empty={waiting ? <Waiting status={conn.status} idle={conn.idle || !setlist} hosted={hosted} /> : undefined}
      footer={
        <>
          {leaderReady && conn.jumpHold && (
            <JumpHoldBar hold={conn.jumpHold} onAnswer={(go) => conn.send({ kind: "jump_answer", id: conn.jumpHold!.id, go })} />
          )}
          <div role="status">
            {leaderReady && (conn.tapsFailed.length > 0 || notAdded) && (
              <p className="border-t border-amber-500/50 bg-amber-500/15 px-4 py-2 text-[0.9em] font-medium">
                {notAdded && `${notAdded} wasn't added. `}
                {conn.tapsFailed.length > 0 && `${conn.tapsFailed.join(" and ")} didn't go through. `}
                {conn.status !== "live" ? "Reconnecting…" : conn.tapsFailed.length > 0 && "Tap again."}
              </p>
            )}
          </div>
          {conn.lastError && <div className="border-t border-destructive bg-destructive/20 px-4 py-2 text-sm">{conn.lastError}</div>}
        </>
      }
    />
  );
}



/** The band screen's own settings, after text size and chords. */
/** Whose slides a leader's tap moves, when ProPresenter runs beside us. */
function Beside({ what }: { what: BesideWhat }) {
  return (
    <p
      className={`px-4 py-1.5 text-sm font-medium ${what === "following" ? "bg-muted text-muted-foreground" : "bg-amber-400 text-zinc-950"}`}
      data-testid="beside"
    >
      {what === "following"
        ? "ProPresenter is on the projector. Your taps move only the band's charts."
        : what === "moving-its"
          ? "You're changing ProPresenter's slides."
          : "You're changing ProPresenter's slides too."}
    </p>
  );
}

function SettingsExtras({
  wakeLock,
  role,
  isLeader,
  hosted,
  member,
}: {
  wakeLock: boolean;
  role: "band" | "leader";
  isLeader: boolean;
  hosted: boolean;
  member?: MemberView;
}) {
  const btn = "rounded-md bg-foreground/[0.05] px-3 py-1.5 hover:bg-foreground/[0.1] transition-colors text-sm";
  const local = localBandWindowLabel() !== null;
  const [inviting, setInviting] = useState(false);
  return (
    <>
      {local && (
        <button type="button" className={btn} onClick={() => void toggleOwnFullscreen()} data-testid="band-fullscreen">
          Full screen
        </button>
      )}
      {/* The operator's own windows share the QR codes on its Band screens panel. */}
      {/* The web app signs out on its Account page, not here. */}
      {member && !member.onLeave && (
        <button type="button" className={btn} onClick={member.onSignOut} data-testid="band-sign-out">
          Sign out
        </button>
      )}
      {!local && !member && (
        <button type="button" className={btn} onClick={() => setInviting((v) => !v)} aria-pressed={inviting} data-testid="band-invite">
          Invite
        </button>
      )}
      {inviting && <Invite url={bandInviteUrl()} />}
      {/* A window on the operator's computer stays awake with it. */}
      {!wakeLock && !local && (
        <span className="basis-full text-xs text-muted-foreground">
          This browser may let the screen sleep. Set auto-lock to “Never” while you play.
        </span>
      )}
      {local && (
        <span className="basis-full text-xs text-muted-foreground">
          A band screen on this computer. Full screen (or F) on its monitor; each one keeps its own text size and capo.
        </span>
      )}
      {role === "band" && !local && !hosted && (
        <span className="basis-full text-xs text-muted-foreground">
          Leading worship? Open <code>/leader</code> on this address for the song palette.
        </span>
      )}
      {role === "leader" && isLeader && (
        <span className="basis-full text-xs text-muted-foreground">
          Leader controls unlocked. Tap a slide to put it on the screen.
        </span>
      )}
    </>
  );
}

/** The band link as a QR big enough to scan across a stage, so the next musician joins from here. */
function Invite({ url }: { url: string }) {
  const canShare = typeof navigator.share === "function";
  return (
    <div className="flex basis-full flex-col items-center gap-2 py-2" data-testid="band-invite-panel">
      <QrCode text={url} label="Scan to open the band screen" large />
      <span className="break-all text-center font-mono text-xs text-muted-foreground">{url}</span>
      {canShare && (
        <button
          type="button"
          className="rounded-md bg-foreground/[0.05] px-3 py-1.5 hover:bg-foreground/[0.1] transition-colors text-sm"
          onClick={() => void navigator.share({ title: "Band screen", url }).catch(() => {})}
        >
          Share link
        </button>
      )}
    </div>
  );
}

function PinPrompt({
  rejected,
  tooManyTries,
  onSubmit,
}: {
  rejected: boolean;
  tooManyTries?: boolean;
  onSubmit: (pin: string) => void;
}) {
  const [value, setValue] = useState("");
  return (
    <form
      className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-4 py-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSubmit(value.trim());
      }}
    >
      <span>
        {tooManyTries
          ? "Too many wrong PINs. Wait 5 minutes, then try again."
          : rejected
            ? "That PIN didn’t match — check the operator screen."
            : "Enter the leader PIN shown on the operator screen:"}
      </span>
      <input
        inputMode="numeric"
        autoComplete="off"
        className="w-24 rounded-md border border-transparent bg-foreground/[0.06] px-2 py-1 text-center tracking-widest"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label="Leader PIN"
      />
      <button type="submit" className="rounded-md bg-primary px-3 py-1 text-primary-foreground">
        Unlock
      </button>
    </form>
  );
}


function Waiting({ status, idle, hosted }: { status: ConnectionStatus; idle: boolean; hosted: boolean }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted-foreground">
      <div className="text-[1.2em]">
        {status !== "live"
          ? hosted
            ? "Connecting…"
            : "Looking for the slides computer…"
          : idle
            ? "Waiting for the service to start"
            : "Waiting for the first slide"}
      </div>
      {status !== "live" && (
        <div className="max-w-sm text-sm">
          {hosted
            ? "Check this device is online. This page reconnects by itself."
            : "Make sure this device is on the same Wi-Fi as the slides computer. This page reconnects by itself."}
        </div>
      )}
    </div>
  );
}
