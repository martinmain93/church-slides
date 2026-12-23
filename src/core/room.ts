/**
 * A running service's rules for who moves the screen. No React, network or
 * clock: the time is passed in, so a recorded service can be replayed
 * (docs/roadmap/DEPENDABLE_ROOM.md).
 *
 *  - Each person's move has a number. The engine is told it, and says with
 *    every suggestion which move it had heard of. One made before the last
 *    person's move is refused.
 *  - A leader's command has an id and the time it was tapped. One that comes
 *    late is refused, and one that comes twice counts once.
 */

/** After a person's move, how long an AI move is checked against it. The
 * engine holds back this long once it has heard; past it, a report that got
 * lost mustn't silence the AI for the rest of the service. */
export const PERSON_HOLD_MS = 5000;

/** A tap is refused when it arrives this long after it was made. */
export const LATE_MS = 2500;
/** A tap with no answer by now didn't go through. Longer than `LATE_MS`, so
 * one that's been called failed can't land afterwards. */
export const TAP_WAIT_MS = 3000;

/** Who moved the screen, and when a person last did. */
export class Moves {
  /** The number of the last person's move; 0 before the first. */
  last = 0;
  /** When it was made. */
  at = Number.NEGATIVE_INFINITY;
  /** The last one made by hand: a tap, a click or a key. */
  private byHand = 0;
  private handAt = Number.NEGATIVE_INFINITY;

  person(now: number, by: "manual" | "voice" = "manual"): number {
    this.at = now;
    this.last++;
    if (by === "manual") [this.byHand, this.handAt] = [this.last, now];
    return this.last;
  }

  /** The same for a request made out loud. Only a hand's move beats one: the
   * request before it mustn't. */
  allowsVoice(heard: number | null | undefined, now: number): boolean {
    if (now - this.handAt >= PERSON_HOLD_MS || this.byHand === 0) return true;
    return (heard ?? 0) >= this.byHand;
  }

  /** Whether an AI suggestion made after move `heard` may move the screen.
   * No number: an engine that has heard of none, or doesn't say. */
  allowsAi(heard: number | null | undefined, now: number): boolean {
    if (now - this.at >= PERSON_HOLD_MS || this.last === 0) return true;
    return (heard ?? 0) >= this.last;
  }
}

/** What a device adds to a command it wants answered. */
export interface Asked {
  id?: string;
  /** When it was tapped, by the slides computer's clock. */
  at?: number;
}

export interface Answer {
  id: string;
  ok: boolean;
  /** The slides computer's clock, for the device to date its next taps. */
  now: number;
  /** Under way, and slow (adding a song): another answer follows. */
  taken?: boolean;
  /** Refused: it came too late, what it names is no longer there, or someone
   * has moved the screen since it was tapped. */
  why?: "late" | "gone" | "newer";
}

/** A device's clock runs a little behind (`HostClock`): this much sooner than
 * someone else's move still counts as after it. */
const CLOSE_MS = 300;

/** Whether a tap made at `at` is older than a choice made at `chosen`: held up
 * on the way, it mustn't undo that. */
export const isOutdone = (at: number | undefined, chosen: number) => at !== undefined && at + CLOSE_MS < chosen;

const REMEMBERED = 64;

/** The commands a service has had, by id. */
export class Commands {
  private seen = new Set<string>();

  /** `do` it, or don't: a repeat, or too old. One without an id (an older
   * device) is always done. */
  take({ id, at }: Asked, now: number): "do" | "repeat" | "late" {
    if (id !== undefined) {
      if (this.seen.has(id)) return "repeat";
      this.seen.add(id);
      if (this.seen.size > REMEMBERED) this.seen.delete(this.seen.values().next().value!);
    }
    return at !== undefined && now - at > LATE_MS ? "late" : "do";
  }
}

/** The slides computer's clock, as seen from a device. Never ahead of what it
 * really is, so a tap is never taken for newer than it is: an answer's time
 * was already past when it got here, and the least past is the best guess. */
export class HostClock {
  private ahead: number | null = null;
  private learned = Number.NEGATIVE_INFINITY;

  get known(): boolean {
    return this.ahead !== null;
  }

  /** Something heard at `now` said the time was `hostNow`. The best of the last minute counts. */
  heard(hostNow: number, now: number): void {
    const ahead = hostNow - now;
    if (this.ahead !== null && ahead < this.ahead && now - this.learned < 60_000) return;
    this.learned = now;
    this.ahead = ahead;
  }

  /** `now` by the slides computer's clock, once known. */
  at(now: number): number | undefined {
    return this.ahead === null ? undefined : now + this.ahead;
  }
}

/** Snapshots can overtake each other when a connection comes back: each has
 * its service's id and a number, and an older one is dropped. */
export interface Stamp {
  service?: string;
  n?: number;
}

export function isOlder(next: Stamp | null | undefined, shown: Stamp | null | undefined): boolean {
  if (!next || !shown || next.service === undefined || next.service !== shown.service) return false;
  return (next.n ?? 0) < (shown.n ?? 0);
}

/** Whether a snapshot tells something the one shown didn't. A room online keeps
 * the last one, and hands it out with the slides computer long gone. */
export function isNews(next: Stamp, shown: Stamp | null): boolean {
  if (!shown || next.service === undefined || next.service !== shown.service) return true;
  return (next.n ?? 0) > (shown.n ?? 0);
}
