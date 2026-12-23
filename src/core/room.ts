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
  private at = Number.NEGATIVE_INFINITY;

  person(now: number): number {
    this.at = now;
    return ++this.last;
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
  /** Refused: it came too late, or what it names is no longer there. */
  why?: "late" | "gone";
}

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

/** The slides computer's clock, as seen from a device. */
export class HostClock {
  private ahead: number | null = null;
  private trip = Number.POSITIVE_INFINITY;
  private learned = Number.NEGATIVE_INFINITY;

  get known(): boolean {
    return this.ahead !== null;
  }

  /** An answer said `hostNow` to something sent at `sent` and heard back at
   * `now`. The quickest trip of the last minute is the best guess. */
  heard(sent: number, hostNow: number, now: number): void {
    const trip = now - sent;
    if (trip < 0 || (trip > this.trip && now - this.learned < 60_000)) return;
    this.trip = trip;
    this.learned = now;
    this.ahead = hostNow - (sent + now) / 2;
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
