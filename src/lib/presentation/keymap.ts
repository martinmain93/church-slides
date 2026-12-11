/**
 * Keyboard map for the presentation view.
 *
 * Centralised so the same definition can drive the runtime handler, the
 * help overlay (later), and tests.
 */

export type PresentationAction =
  | "nextSlide"
  | "prevSlide"
  | "nextSong"
  | "prevSong"
  | "toggleBlankBlack"
  | "toggleBlankWhite"
  | "firstSlideOfSong"
  | "lastSlideOfSong"
  | "toggleFullscreen"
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
  { keys: ["Home"], action: "firstSlideOfSong", description: "First slide of the song" },
  { keys: ["End"], action: "lastSlideOfSong", description: "Last slide of the song" },
  // "." is a clicker's blank-screen button.
  { keys: ["b", "B", "."], action: "toggleBlankBlack", description: "Black blank" },
  { keys: ["w", "W"], action: "toggleBlankWhite", description: "White blank" },
  { keys: ["F11"], action: "toggleFullscreen", description: "Fullscreen" },
  // Only leaves full screen: a stray Escape must never end the service.
  // Ending it is the button.
  { keys: ["Escape"], action: "exitFullscreen", description: "Leave full screen" },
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
