---
title: Which files can I import?
summary: The song files and other apps Church Slides can read.
words: formats import file types chordpro onsong openlyrics opensong songselect usr pro propresenter openlp osz freeshow easyworship proclaim pdf text cho
devices: [computer, web]
covers:
  - sidecar/auto_presenter/chords/**
  - src-tauri/src/other_apps.rs
  - src/components/library/UnreadableFiles.tsx
---

If you're not sure what you have, drop it on your list of songs. A file it can't read changes nothing.

| From | How |
| --- | --- |
| ProPresenter | On the same computer, choose it under **Import** (version 22 or later) |
| FreeShow, OpenLP or OpenSong | On the same computer, choose it under **Import** |
| CCLI SongSelect | Download the song there, then import the file |
| Chord sheets | PDF, ChordPro, OnSong or plain text |
| EasyWorship, Proclaim and others | Export the songs as text or OpenLyrics if the app offers it, then import those files |

:::details[An older ProPresenter, or one on another computer]
In ProPresenter, choose File, then Export.

- "Presentation…" makes a file for each song.
- "Playlist…" keeps the songs and their order together.
- In older versions, "Text" makes one file with the whole library.

Import those files on the slides computer. After a text export, check the names of the verses and choruses, because the app has to guess them.
:::

:::details[It still can't read my file]
On the slides computer, press **Send feedback** and tell us what the file was, so we can add it.
:::

:::details[Technical details]
| Kind | Files |
| --- | --- |
| ChordPro | `.cho`, `.chopro`, `.chordpro`, `.pro` |
| OnSong | `.onsong` |
| OpenLyrics | `.xml`, also exported by OpenLP |
| OpenSong | Song files with no ending. Drag them in |
| SongSelect | `.usr` (words only), `.txt` |
| ProPresenter 7 and later | `.pro`, `.proplaylist` |
| OpenLP services | `.osz` |
| Sheets | `.pdf` with real text, not a scan |
| Plain text | Words, or chords over words, with names like "Verse 1" and "Chorus" |
:::
