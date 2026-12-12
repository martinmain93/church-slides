/**
 * Keyboard map for the presentation view.
 *
 * Centralised so the same definition drives the runtime handler, the "?"
 * key list (`LiveKeysHelp`), and tests.
 */

export type PresentationAction =
  | "nextSlide"
  | "prevSlide"
  | "nextSong"
  | "prevSong"
  | "toggleBlankBlack"
  | "firstSlideOfSong"
  | "lastSlideOfSong"
  | "slideNumber"
  | "showKeys"
  | "toggleFullscreen"
  | "enterFullscreen"
  | "exitFullscreen"
  | "toggleDebug";

export interface KeyBinding {
  /** `KeyboardEvent.key` value(s) that trigger the action. */
  keys: string[];
  action: PresentationAction;
  /** `cmd` on macOS, `ctrl` on Windows/Linux. */
  meta?: boolean;
  ctrl?: boolean;
  shift?: boolean;
  description: string;
}

export const PRESENTATION_KEYMAP: KeyBinding[] = [
  // PageDown, PageUp and Space are what most presentation clickers send.
  { keys: ["ArrowRight", "PageDown", " "], action: "nextSlide", description: "Next slide" },
  { keys: ["ArrowLeft", "PageUp"], action: "prevSlide", description: "Previous slide" },
  { keys: ["ArrowDown"], action: "nextSong", description: "Next song" },
  { keys: ["ArrowUp"], action: "prevSong", description: "Previous song" },
  { keys: ["Home"], action: "firstSlideOfSong", description: "First words of the song" },
  { keys: ["End"], action: "lastSlideOfSong", description: "Last slide of the song" },
  // Numbers, not section letters: B is already black.
  {
    keys: ["1", "2", "3", "4", "5", "6", "7", "8", "9"],
    action: "slideNumber",
    description: "Slide 1–9 of the song (1 is its first words)",
  },
  // "." is a clicker's blank-screen button.
  { keys: ["b", "B", "."], action: "toggleBlankBlack", description: "Black blank" },
  { keys: ["F11"], action: "toggleFullscreen", description: "Full screen" },
  // A clicker's start/stop button sends F5 and Escape in turn: F5 goes back in.
  { keys: ["F5"], action: "enterFullscreen", description: "Back to full screen" },
  // Only leaves full screen: a stray Escape must never end the service.
  // Ending it is the button.
  { keys: ["Escape"], action: "exitFullscreen", description: "Leave full screen" },
  { keys: ["?"], action: "showKeys", description: "Show these keys" },
  // Debug panel — Cmd+D on macOS, Ctrl+D elsewhere; we accept either.
  {
    keys: ["d", "D"],
    action: "toggleDebug",
    meta: true,
    description: "Toggle debug panel",
  },
  {
    keys: ["d", "D"],
    action: "toggleDebug",
    ctrl: true,
    description: "Toggle debug panel",
  },
];

export interface MatchInput {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Return the first matching binding, or `null`. */
export function matchKey(
  bindings: KeyBinding[],
  ev: MatchInput,
): KeyBinding | null {
  for (const binding of bindings) {
    if (!binding.keys.includes(ev.key)) continue;
    // Alt+key is a system or menu shortcut, not a live key.
    if (ev.altKey) continue;
    if (Boolean(binding.meta) !== Boolean(ev.metaKey && !ev.ctrlKey)) {
      // require meta when set; forbid meta when unset (and no ctrl)
      if (binding.meta && !ev.metaKey) continue;
      if (!binding.meta && !binding.ctrl && (ev.metaKey || ev.ctrlKey)) continue;
    }
    if (binding.ctrl && !ev.ctrlKey) continue;
    if (binding.meta && !ev.metaKey) continue;
    if (binding.shift && !ev.shiftKey) continue;
    return binding;
  }
  return null;
}

/** How a key looks in the "?" list. */
export function keyLabel(key: string): string {
  const named: Record<string, string> = {
    ArrowRight: "→",
    ArrowLeft: "←",
    ArrowDown: "↓",
    ArrowUp: "↑",
    PageDown: "Page Down",
    PageUp: "Page Up",
    " ": "Space",
    Escape: "Esc",
  };
  return named[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** The live keys as the "?" list shows them: one row per action, upper-
 * and lower-case letters once, the debug panel left out. */
export function liveKeyRows(): { keys: string[]; description: string }[] {
  // The list is on the operator screen, where F5 / Esc don't act (its window
  // isn't the room's).
  const hidden = new Set(["toggleDebug", "enterFullscreen", "exitFullscreen"]);
  return PRESENTATION_KEYMAP.filter((b) => !hidden.has(b.action)).map((b) => {
    if (b.action === "slideNumber") return { keys: ["1–9"], description: b.description };
    const keys = [...new Set(b.keys.map(keyLabel))];
    return { keys, description: b.description };
  });
}
