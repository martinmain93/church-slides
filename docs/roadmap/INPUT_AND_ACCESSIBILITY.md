# Keyboard, right-click, multi-select and accessibility

**Status:** Built, all five phases (2026-12-11 and 12). Left open: general undo ([UNDO](UNDO.md)), copy and paste of slides, and checking the iPad keys and a clicker on real hardware.
**Date:** 2026-12-11

A review of all three platforms: desktop and web (the same React screens in
`src/components/`) and iOS (`apps/ios/`). It's a code review; nothing was
measured in the running apps yet, so check each item in the app as it's
built.

Every item is judged against [PRODUCT_PRINCIPLES](../PRODUCT_PRINCIPLES.md):
a shortcut or a right-click menu repeats something that's already one click
away, never the only way to do it. No new concepts.

## Phase 1: live-service safety (do first)

**Built 2026-12-11.** Escape only leaves full screen (the Exit and Stop
presenting buttons end a service). PageDown, PageUp and Space move the slides; "."
blanks to black; Home goes to the song's first words (past the blank each
song starts with live) and End to its last slide. Space still presses a
focused button and types in fields. Checked in the dev app; not yet with a
real clicker.

1. **One Escape ends a live service.** In the operator view, Escape leaves
   full screen if it's on, and otherwise calls `onExit` at once
   (`usePresentationSession.ts`, `exitFullscreenOrPresentation`), which
   goes back to the service page (`AppShell.tsx`, `exitService`) with no
   confirm. The operator window usually isn't full screen, so one stray
   Escape ends the service. `ui/Menu.tsx` already guards against exactly
   this. Fix: Escape only leaves full screen; ending a service is the
   button (or a confirm).
2. **Presentation clickers.** The live keymap (`lib/presentation/keymap.ts`)
   knows the arrows, B, W, F11 and Escape. Most clickers send PageDown and
   PageUp; some send Space, "." (blank) or F5. Add:

   | Key | Action |
   | --- | --- |
   | PageDown, Space | Next slide |
   | PageUp | Previous slide |
   | "." | Black (as B) |
   | Home / End | First / last slide of the song |

   Check with a real clicker (a Logitech R400 or similar).

## Phase 2: keyboard

**First part built 2026-12-11:** live 1–9 (counting from the song's first
words) and a "?" key list drawn from `PRESENTATION_KEYMAP`, on the operator
screen only (a one-screen service is the projector); Cmd+F on a Mac, Ctrl+F
elsewhere, and "/" focus the page's search (Home, Library, service page; not
the live search, which would swallow the clicker) and Cmd/Ctrl+N presses its
New button, through `data-page-search` /
`data-page-new` (`src/lib/pageShortcuts.ts`, desktop only: the web app
leaves those keys to the browser, and a test keeps it that way).
**Still open:** iPad Cmd+F / Cmd+N / Cmd+Return. `.keyboardShortcut` on the
toolbar buttons and on a hidden Find button (with `.searchable(isPresented:)`,
since iPadOS 26 folds search into a button) built fine, but none fired from
XCUITest `typeKey` on an iPadOS 26 simulator, while plain keys did. Next: try
it on a real iPad keyboard, and if it still doesn't fire, use the iPadOS 26
menu bar (`.commands` with focused values), which also shows the shortcuts.
Also built 2026-12-11: ↑/↓ through search results (Enter opens, or adds at
once; a mouse still takes two clicks), focus after New, a typed passage in a
service's song search offered from the Bible, the one-screen bar hidden by
any key, W dropped. Decided not to do: reaching slides past 9 by number,
numbers in a reading, a Mac-only full-screen key (F5 is enough).
**Built 2026-12-12:** the Mac menu bar (File: New Service ⌘N, New Song
⇧⌘N; Edit: Find ⌘F; Church Slides: Settings ⌘,), ignored during a live
service (`src-tauri/src/app_menu.rs`, `src/lib/appMenu.ts`); on iPhone and
iPad the same three as `.commands`, which iPadOS 26 shows in its menu bar
(not yet pressed on a real keyboard). Cmd/Ctrl+Z answers the newest "Undo"
toast (deleted slides come back where they were).
Still open: general undo (its own story, [UNDO](UNDO.md)), and copy and
paste of slides (Duplicate covers it). Windows has no menu bar: its
shortcuts work, and the "?" list and tooltips name them.

What exists: live arrows, B (W dropped 2026-12-11), F11, Escape (leaves full screen only), F5
(back to full screen), clicker keys, Home/End, 1–9, "?" key list on the
operator screen; Cmd/Ctrl+F, "/" and Cmd/Ctrl+N on desktop planning pages; prep arrows, Enter to edit,
Delete to remove; keyboard dragging with screen-reader announcements in the
service outline (`ServiceBuilder.tsx`); chord digits 1–7 in the chord editor
(desktop and iOS); F for full screen on the band screen; normal copy, paste
and undo in text fields.

| Item | Detail |
| --- | --- |
| Jump to a slide live | **Built.** 1–9 goes to slide *n* of the current song (not in a reading: its slides start at verse numbers). (Section letters clash with B for black, so numbers.) |
| Find | **Built** (desktop). Cmd/Ctrl+F (and "/") focuses the search on Library, Home and the service builder, opening a folded search; Esc clears and leaves it |
| New | **Built** (desktop). Cmd/Ctrl+N: a new song in the Library, a new service on Home; the New tooltips name it |
| Undo | **Partly built.** Cmd/Ctrl+Z after deleting slides (the toast's Undo). Songs and services keep their confirm instead. The rest in [UNDO](UNDO.md) |
| Copy and paste slides | Cmd/Ctrl+C/V on selected slides, across songs. Only once multi-select exists; Duplicate covers it until then |
| Finding the shortcuts | A real Mac menu bar (File: New Service, New Song; Edit: Find; Service: Present, Blank), which shows shortcuts where Mac users look. Today only Tauri's default Mac menu, nothing on Windows. The "?" list and the Mac menu bar are **built** (File and Edit; Present and Blank stay on the operator screen, where they belong during a service) |
| iPad keyboard | **Built** as `.commands`: New Service ⌘N, New Song ⇧⌘N, Find Songs ⌘F. Cmd+Return to save not done (Save is the toolbar's confirm button) |
| Web | **Done, with a test.** Keep shortcuts clear of browser keys. Cmd+D (debug) is the bookmark key: make sure it isn't bound on the web |

## Phase 3: right-click and long-press menus

Today there's one: slide cards (`SetlistSlideCard.tsx`), which opens the
same menu as "⋯". That's the pattern to copy. iOS has no `contextMenu`
anywhere; its only row action is swipe-to-delete on services.

Fix the existing one first: open it at the pointer, and list every card
action, including Edit and Split (today hover buttons only).

Then add, each a copy of buttons that already exist:

| Where | Items |
| --- | --- |
| Library song row | Open, Add to service…, Duplicate, Delete |
| Home service row | Open, Present, Duplicate, Delete |
| Service outline item | Change key, Style, Remove |
| Live grid slide | Go to slide, Edit text, Remove (the card menu) |
| Live song header | Change key, Remove song |
| iOS song and service rows | The same, as long-press menus |

Build them on one shared menu (`ui/Menu.tsx`, with a pointer position), so
the "⋯" and the right-click are the same list by construction.

**Built 2026-12-12**, on one shared menu (`useContextMenu` in
`ui/Menu.tsx`: at the pointer, kept on screen, the menu key opens it under
the row, arrow keys inside, text fields keep the system menu):

| Where | Items as built |
| --- | --- |
| Slide card (prep) | Edit text, Split, Insert slide, Duplicate, Delete; "⋯" is the same list |
| Library song row | Open, Add to one of the next 3 services, Delete |
| Home service row | Open, Delete |
| Service outline item | Open, Move up, Move down, Remove |
| Live song header | Go to its first words, Remove |
| Live song list row | Show its slides, Remove |
| iOS song row | Open, Edit song (long press) |
| iOS service row | Open, Share, Delete (long press) |

Left out to keep each menu to buttons that already exist one click away:
Duplicate a song or service, Present from Home (Start is the row's button),
Change key and Style (their own pickers).

## Phase 4: multi-select

Today there's none anywhere. Add it only where repetition is real, after
undo (phase 2):

| Where | Do it? | Why |
| --- | --- | --- |
| Slides in a song (prep) | Yes | Trimming a long song is four separate deletes today. Cmd-click and Shift-click, then Delete, Duplicate or drag the group. The cards already show a selected state |
| Library songs | Yes, small | Delete duplicates; add several to a service. Only those two actions |
| Home services | Maybe | Clearing old services. Low |
| Service outline | No | 5–8 items; dragging one at a time is fine |
| Live grid | No | One slide at a time; more selection only adds mistakes |
| iOS | Library only, later | Standard Edit → select → Delete |

**Built 2026-12-12:** slides in prep take Cmd/Ctrl-click and Shift-click;
Delete and Duplicate act on the group, and Undo (or Cmd/Ctrl+Z) puts deleted
slides back where they were. Library songs take the same clicks (for people
who may edit), with a bar for Add to service and Delete. Escape clears a
group. Not done: dragging a group (one card at a time, as before), Home
services, and iOS (swipe and long press cover it).

## Phase 5: accessibility

**What matters for this app:** the projected screen (contrast, size, fit:
for the whole room), keyboard-only operating, legibility of the operator
screen in a dim booth, colour never the only signal, large text for people
following on a phone or band screen, and screen readers on the planning
screens (ordinary form work).

**What matters less:** screen readers during a live service (driving a
projector is visual), captions, audio description.

Where it stands:

| Area | Desktop and web | iOS |
| --- | --- | --- |
| Real buttons | Good (one clickable div: a backdrop) | Native |
| Labels on icon buttons | Good | Good where it matters |
| Focus rings | Good; hover buttons also show on focus | Native |
| Reordering without a mouse | Partial: service outline only | Native (`onMove`) |
| Menus | Weak: focus doesn't move in, no arrow keys | n/a |
| Status announcements | AI status, Ask, updates | Haptic on section change; VoiceOver silent on slide change |
| Text size | 178 uses of 9–11 px text (slide-card labels and others) | Good: Dynamic Type, scaled lyrics |
| Reduced motion | Partial (AI pulse, stage drift) | Short animations; not checked |
| Colour only | Keys and sections always have text | Same |

Work:

1. **Menus:** focus the first item on open, arrow keys between items, focus
   back to the trigger on close (`ui/Menu.tsx` and the slide-card menu).
2. **Keyboard dragging for slide cards:** the same `KeyboardSensor` and
   announcements the service outline uses, in `SetlistSongSlides.tsx`,
   `OperatorView.tsx` and `SongPreview.tsx`.
3. **12 px minimum** for operator-screen text.
4. **Contrast warning in the look editor** when the words' colour is too
   close to the background (WCAG AA, 4.5:1). Automatic, no new setting.
5. **Reduced motion everywhere:** one global rule for transitions, not
   per-component.
6. **iOS:** announce slide changes to VoiceOver on the follow screen
   (low priority).

**Built 2026-12-12:**

1. Menus: done, in the shared `Menu` and the right-click menus.
2. Keyboard moving for slide cards: Option/Alt+arrow moves the selected
   card in prep, announced to screen readers. (Simpler than a
   `KeyboardSensor` drag, and the same result.) Not on the live grid: there
   the selected card is the slide on screen, so a move would change what
   the room sees.
3. Operator-screen text is at least 12 px; key badges grew to match.
4. **No contrast warning**: the look editor has no colour picker, only
   tones, and the worst tone pairing is 6.66:1 (AA asks for 4.5). A test
   (`toneContrast.test.ts`) fails if a new tone drops below AA.
5. One global reduced-motion rule (`globals.css`), leaving the projected
   screen's own transitions and loading spinners alone.
6. iOS: VoiceOver announces each new slide on the follow screen.
