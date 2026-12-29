# Church Slides brand

The mark is a pointed stained-glass window with Y tracery, a lyric slide in the middle,
and a faint projector beam rising from the foot of the window to the slide.

## Files

| File | Use |
|---|---|
| `church-slides-mark.svg` | The mark on dark backgrounds. |
| `church-slides-mark-light.svg` | The mark with slightly deeper glass, so it holds its edge on light backgrounds. Also used in the website header. |
| `church-slides-lockup.svg` | Mark and wordmark, cream lettering, for dark backgrounds. |
| `church-slides-lockup-light.svg` | Mark and wordmark, plum lettering, for light backgrounds. |
| `../src-tauri/icons/app-icon-source.svg` | The app icon: the mark on a plum rounded square, on the macOS icon grid. Every file in `src-tauri/icons` is generated from it with `pnpm tauri icon`. |

The tracery lines in the marks and lockups are cut through (an SVG mask), so the
background shows in them; put the mark straight on the page, not on a tile. The
lockups' lettering is outlined, so they don't need the font installed.

## Type

One typeface, **Instrument Sans**, for the name and everything else. It's a Google Font
under the SIL Open Font License. The app and the web app bundle it via
`@fontsource-variable/instrument-sans`; the website and the help serve it from
`site/fonts/`. What's projected has its own typefaces, chosen in Display look
(`src/lib/look.ts`), and never follows this one.

- **Four sizes:** small (14px), text (16), heading (20) and title (36). The front pages of
  the website and the help have a bigger title. They're in `site/theme.css`, and
  Tailwind's `text-*` classes only give these four.
- **Two weights:** normal, and semibold (600) for names, headings and buttons.
- No words in capitals, except where a church chooses them for its slides.

## The look

- **Yellow is a highlighter.** It goes behind the one thing to press or the thing
  picked, and round the slide on the screen. It's not for icons, lines or headings,
  and on white it's never the colour of words: links are ink, underlined.
- **Tiles are grey, without a line round them.** Panels at the side are the same grey.
- **Other colours mean something:** green is live, red is wrong or can't be undone, amber
  is worth a look, blue is a chord (in the song editor's palette, a chord has the colour
  of its root, to match it to the words). Nothing else has a colour of its own.
- A song's key is a plain letter.

## Colours

The colours of the app, the web app, the website and the help, light and dark, are all in
`site/theme.css`. These are the mark's own:

| Role | Hex |
|---|---|
| Plum (icon background, ink on light) | `#221322` |
| Slide | `#FFF6E4` |
| Slide text | `#2A1A14` |
| Top pane | `#FFE7A0` → `#F6C453` |
| Left pane | `#F4B45A` → `#E2605E` |
| Right pane | `#FAD062` → `#F09A3A` |
| Lower pane | `#E4572E` → `#8E2D5C` |
| Beam | white at 26% opacity |

The light mark's deeper glass: top `#F4BC45` → `#EC962C`, left `#EE9447` → `#CF4A58`,
right `#F2B53E` → `#E47E2A`, lower `#DC4B2B` → `#7A2450`.
