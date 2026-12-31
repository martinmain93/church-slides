# Changelog

What's new in each version of Church Slides, in plain words for the people
using it. This file feeds the download site's changelog page, the GitHub
release notes, and the "update available" pop-up in the app.

Add a line under "Unreleased" as each change lands. `scripts/bump_version.sh`
turns that heading into the new version and its date, and `scripts/release.sh`
refuses to release a version that has no entry here.

## Unreleased

- Changed: **Ask leaves choosing the songs to you.** The button that made next Sunday's service now helps you plan it: Ask offers a few songs you haven't sung lately, asks if there's a theme or a scripture in mind, and you add the ones you want. Give it your list, or a photo of it, and it makes the service as before.
- Changed: Ask doesn't write prayers, give counsel, say what a passage or a lyric means, or type out Bible verses from memory. It can put your own words on a slide and fix the typos.
- Fixed: the question the app asks when you first open it now says when your songs, services and audio leave the computer.
- New: **Church Slides and ProPresenter together,** on a Mac that runs both. One button switches the projector between them, and with ProPresenter's Enable Network on, your slides and the band's charts follow its songs. Church Slides never touches ProPresenter's slides unless you choose **Either one** for the service. **Sync with ProPresenter,** on the service's page, walks you through the setup. Then the leader's screen, the clicker and the AI move them too, with a bar that says so.
- Changed: **on a tablet or larger, the band's chart stands still.** The whole song shows in columns, as large as fits, with the order along the top and each part written once. The part being sung is marked, and the page turns only when it has to. Tap the middle for the controls, and swipe, or tap an edge, to turn the page or change song; page-turner pedals work too. Practising in the web app looks the same. Phones and the leader's screen haven't changed.
- New: **swipe between songs, and pinch the words larger or smaller,** on a phone or tablet. When you practise a service in the web app, or on an iPhone or iPad, swipe left for the next song and right for the one before. Two fingers change the text size, on band screens too, and your device remembers it.
- Changed: **Aa** sizes the song's words and chords, and leaves the title and the row of songs above them alone.
- Changed: **a simpler look, the same everywhere:** the app, the web app, the website and the help. One typeface, fewer sizes and colours, and yellow for the thing to press or the thing picked. What the projector shows is as it was. On the web, choose light or dark in one place and the rest follow.
- New: in the web app, **Help** and the light or dark button are in the sidebar, and under Account on a phone.
- Changed: on a phone in the web app, pressing a song in a service opens its chords. Its slides are under **Slides**.
- Improved: **the song editor is tidier.** Fill from PDF, Edit as text, sharps or flats, and chords as numbers are under the three dots.
- Improved: on a phone or tablet, a slide has one small button in its corner instead of up to three over its words.
- Fixed: adding the first song to a service no longer moves the song list under your pointer.
- Fixed: pressing a song near the end of a service marks that song, not the one above it.
- Improved: songs and services hold their place in grey while they load, instead of the word "Loading", and buttons in the web app respond the moment they're pressed.
- Improved: a song changed for one service has a small pencil in the list instead of "edited", so its title has more room.
- Improved: **Verse order** (it was **Order**) works the same in a service and in the song editor. Press × to take a part out, **Add** to sing one again, or type it by name, such as "Verse 1, Chorus".
- Improved: **chords no longer push the words apart.** A chord wider than its word reaches over the next one, in the song editor, the web app and on band screens.
- Improved: the chord editor is calmer: one line says what to do, and the keyboard shortcuts are behind its (i). On a phone, all its buttons are in view.
- Improved: with the song search closed, **Add** under a service's list opens it, in place of two small icons.
- Improved: in the list of songs, keys and slide counts line up.
- Changed: the "Set leader" role is **Worship leader**.
- Improved: a slide's name, such as Verse 1, sits above it instead of over its words.
- Improved: practising from a service in the web app, a button after the last line opens the next song.
- Changed: a song's key is a plain letter, and Verse, Chorus and Bridge are no longer in different colours. The words say it.
- Improved: small writing is bigger, and easier to read in light and dark.

## 0.6.0 — 29 December 2026

- Fixed: **Export library keeps everything.** The file now has your chords, keys, text slides and services as well as the words. Importing one adds to your library and can be cancelled; it never deletes a song or its chords. It also brings back a song your organization had deleted.
- Fixed: **clicking a slide brings the words back** after the AI blanks the screen because nobody was singing.
- Fixed: **Listen online can be turned on for Windows and Intel computers,** which can't run the live AI by themselves. Your organization's plan has to include it.
- Fixed: when listening online drops during a service, a slower computer only points out where the band is until it's back. It no longer tries to change the slides itself.
- Fixed: **Screens…** appears when a projector is plugged in during a service. Before, you had to stop and start again.
- Fixed: choosing or testing a microphone in Settings counts as setting it up.
- Changed: **with one screen, a service fills it straight away,** and Esc ends the service. A note at the bottom says so for a few seconds.
- Changed: the first time you run a service with the AI on, it asks whether the AI should change the slides or only help.
- Changed: **slides are the default look,** and the words scroll only if you choose it. The app remembers your last choice, for your whole organization if you're in one. If you had chosen scrolling, choose it once more in Display look.
- New: **Display look** says when a change reaches everyone in your organization.
- Changed: it's **service** and **Bible** everywhere, in place of the last few "setlist"s and "Scripture"s.
- Fixed: the web app's error reports now reach us. The browser was blocking them. You can turn them off under Account.
- New: in the web app, **Send feedback** and **Join with an invite** are under Account. You can also join with an invite before signing in.
- New: the iPhone app has them too, in **Account**.
- New: **help on the website,** at churchslides.app/docs: a Quickstart and short step-by-step articles. Open it from the Help menu on a Mac, or from Settings → Other.
- New: while Listen follows you in the web or iPhone app, it notices when you're playing in another key ("Sounds like you're in C"). One tap moves the chords there, just for you.
- Improved: **Listen keeps steadier.** It stays with the chorus you're on when the same words come again further down, and it no longer rushes off to another part on a guess. The green bar now arrives with the page, not a couple of seconds after it.
- Fixed: turning Listen on or off no longer moves the page. It begins from the part you're looking at.
- New: on the iPhone app, "Fits next" suggests songs that follow well, by key and tempo: under a song, and when adding to a service. One that's suggested in another key opens, or is added, in that key.
- Improved: on the iPhone app, anyone can try a song from a service in another key, just for themselves. Before, the key button did nothing for people who can't change the service.
- Fixed: when you change the slide just as the AI does, yours stays. Before, a move the AI had already decided on could land on top of it.
- New: on the leader's screen, a tapped slide or song is marked straight away, and it says so if the tap didn't go through. A tap held up by a bad connection no longer lands late.
- Fixed: changing the slide by hand just after someone asks for one out loud keeps yours. The spoken request could come back a few seconds later and move the screen.
- Fixed: tapping "Show" twice on a slow connection could leave the screen blank.
- Fixed: after the slides computer's internet dropped and came back, a leader following online could be left unable to move the slides, and new devices couldn't join.
- Fixed: a quick double tap on the leader's screen counted as two taps. It could skip a slide, leave a song half way through, or undo Blank.
- Improved: adding a song from the leader's screen shows "Adding…" until it's in the service, and says there if it didn't go through.
- Fixed: taking a blank off, with the button, B or a leader's "Show", always brings the words back. After a long quiet moment the screen could stay black.
- Fixed: a leader can still add a song after another computer took one out of the running service. The song on the screen stays there, even if it's the one taken out.
- Fixed: if the AI stops while it has blanked the screen, the words come back.
- Fixed: picking another song while the AI had blanked the screen for one it didn't know shows it straight away.
- New: a leader following online gets "Go now" and "Stop" when the AI wants to jump to another song, like one on the building's network.
- Improved: without a full band playing, Listen opens the next song of a service a little sooner. With or without one, the page keeps still until it does instead of jumping around the last song.
- Fixed: "Fits next" could call a minor key written with ♯ or ♭ signs (F♯m) the same key as a major one.
- Fixed: tapping "Follow" just as the singing caught up could turn Listen off.
- Fixed: on a Mac that was very busy, the AI could stop and restart in the middle of a song.
- New: **Ask sees long jobs through.** Ask for "fix every song" and it shows how far it has got, stops cleanly if it runs into a limit, and says what's left. **Carry on** picks it up from there.
- New: **Ask fixes a song's words from its sheet.** Give it the sheet, or type or photograph the line. It shows what changed, before and after. It won't add words it can't find in what you gave it, and tells you which.
- New: **Ask answers how-to questions** about Church Slides, such as getting the chords on an iPad, from the same articles as the website's help.
- New: **add a song Ask suggests with a tap**, and take it off again the same way.
- New: **give Ask a bulletin or order of service** (PDF or text) and it builds the service from it.
- Improved: **Ask suggests what's useful where you are**, such as songs without chords in the service you have open, and the next step after a request: whether the service it made is ready, or fixing what a library check found. When a match is unclear it gives you the choices to tap, asks for missing sheets, and shows the service it made with its keys.
- Improved: Ask lists every file it brought in, and any it couldn't read or add. A failed request has **Try again**.
- Improved: before deleting a service, Ask shows which songs are in it, and the button names the service. Before deleting a song, it shows which services use it.
- Improved: Ask's lines say what changed in a service, and keep its questions with your answers. **Undo** also takes back what a sheet changed on a song that was already in the library.
- Improved: when a sheet takes the place of chords a song already had, Ask says so, and how its key changed.
- Improved: before merging two songs, Ask shows which copy goes and which stays.
- Improved: Ask keeps what you tell it to remember, and only that.
- Improved: **Stop** puts a message that was waiting its turn back in the box.
- Improved: Ask shows you words it wrote itself before putting them on a slide, and asks before a whole verse comes out of a song.
- Fixed: Ask no longer gets stuck when the connection stalls. **Stop** always works, and a change isn't made twice.
- Changed: Ask always uses its careful model. The choice between Careful and Quick in Account is gone.
- Improved: a dot on **Ask** shows when it has an answer or a question for you while it's closed.
- Improved: when your organization's Ask time for the day runs out, Ask says when it's back.
- Improved: Ask asks before an edit takes most of a song's words out.
- Improved: Ask won't delete or merge anything because a file you gave it says to, and always asks you before it does either.
- Changed: the button that turns the slide-following AI on has its own icon, so it isn't mistaken for Ask.
- Fixed: asking Ask to change some of a service's songs, such as their keys, could take the others off. It now keeps them, and asks before taking off a song you didn't mention, even when you say "don't remove any".
- Fixed: Ask could say it had changed something when it hadn't.
- Fixed: a message waiting its turn in Ask could be sent after a service started. It goes back in the box instead.

## 0.5.6 — 22 December 2026

- Fixed: practice that used up its time could stop your organization's live services from listening online for a few minutes.
- Fixed: on the practice chart, a song opened while Listen was still starting could be missed, and a song change could move the page under someone still scrolling. After losing its signal, a phone gets its place back even when everyone's places are taken.
- New: while Listen follows you, a soft bar shows beside the part of the song being sung. It fades when nobody has sung for a few seconds, and Listen keeps your place.
- Changed: Listen turns off after five minutes in a quiet room, and says so.
- Fixed: on the iPhone app, a song whose words or order were changed for one service shows and follows that service's version, with its chords. Editing a song's words from a service now says that it changes the song in your library.
- Improved: on the iPhone app, trying a song in another key doesn't stop Listen.
- Fixed: saying "No thanks" to one organization could join you to another that had also added you.
- Fixed: a shared computer goes back to its own songs when the person who signs in isn't in the organization whose library is open.
- Fixed: one failed request no longer hides adding people by email.
- Fixed: a song added from "Fits next" goes in the key it was suggested in. Before, it could go in its usual key instead.
- Fixed: removing one person while they were listening could stop others in the organization from listening for a few minutes.
- Improved: on the iPhone app, Songs and Add look for songs just added on another device when you open them.
- Fixed: in the web app and on band screens, a song whose words were changed for one service keeps its chords. Before, adding a line could take a whole verse's chords away.
- Fixed: if someone is taken out of an organization and added back during a service, the computer stays on its songs.
- Improved: in Settings → Account → Team, change the role of someone who hasn't joined yet on their own row, and undo removing them.
- Improved: in the web app, editing a song from a service says that it changes the song in your library, and Back returns to the service. On the iPhone app, a service marks its edited songs.
- Changed: when a song is in a service more than once, choose which one to remove in the service itself.
- Improved: planning a service stays quick in a big library.

## 0.5.5 — 22 December 2026

- New: **"Fits next" when you plan a service or practise.** After the service's last song, the song search offers up to three from your library in a close key, with a similar tempo or time signature, and says why. The web app does the same after the last line of a song you're practising on its own. It needs a chord chart with a key, tempo or time signature.
- New: **practice that follows you**, for organizations whose plan includes online AI. On the web app, open a song and press **Listen**: the chart scrolls along as you sing and play, and opens the service's next song when you start it. Scroll by hand whenever you like, and **Follow** picks it back up. The sound is used to find your place and isn't kept. It follows singing, so playing alone won't move it.
- New: **add people to your organization by email.** In Settings → Account → Team, type the address; whoever signs in with it is in, with no link to send. Good for the church's own computer. Someone already in an organization is asked first. Invite links still work.
- Improved: **signing in shows your organization's library** right away, and says so. Before, the computer stayed on its own songs until you switched libraries. In several organizations, it asks which. The computer's own songs stay, one switch away. If you leave an organization, the computer goes back to its own songs.
- Changed: a service from **this computer's own library** no longer goes to your organization's band links. Open your organization's library before starting to include them; the band screens panel says so.
- Fixed: on the web, an empty song list pointed to a button by the wrong description, and to people who couldn't use it. Now only the owner is told, and it names the button.
- Improved: adding to a service, a song that's already in it now opens to **Add again** and **Remove from service** with one click or tap. On a phone's web app, **Done** goes back to the service, where an X did. The iPhone app offers both choices too.
- Improved: a song's key is always a circle, whether it's G or F#m, on the iPhone app and its widget too.
- Improved: the first time an organization's library downloads, the app says it's downloading rather than looking empty.
- Fixed: starting the app without the internet could show a technical network message under the library's name instead of "Offline".

## 0.5.4 — 21 December 2026

- Fixed: **spoken requests stopped working about 15 minutes into a session**, and every request showed "no action".
- Improved: spoken requests use a more accurate, faster AI model, and are on for anyone signed in to an organization. They no longer fall back to a model downloaded to this computer: without the internet, the slides just keep following the singing.
- Fixed: Ask's microphone could miss your first words. It now says "Starting the microphone…" until it can hear, keeps everything from then on, and shows a small level meter while it listens.

## 0.5.3 — 18 December 2026

- Improved: the AI keeps up faster: the Mac's engine scores lines about 40% faster, and listening online answers about a third sooner when several computers share the server.
- Fixed: the AI could skip a verse on a weak match, such as verse 1 to verse 3.
- Improved: when the band sings a library song that isn't in the set, the screen blanks once the current song stops fitting, and the song comes in sooner.
- Improved: when another library song shares the lines being sung, its name shows as "Maybe:" beside the song the AI brought in, and the AI swaps it in, in the same place, if it turns out to fit better.
- Fixed: with Even out lines on, a slightly long line could lose the spaces between its words.
- Fixed: importing a PDF chord sheet could leave part of a chord (such as "7 sus 2(no3)") as a line of lyrics. Re-import the song, or delete the line, to fix one already in your library.
- Fixed: update notices from older versions showed stray asterisks.
- Improved: **listening online on Windows and Intel Macs now follows where the band is in a song**, as Apple silicon Macs do, so slides change sooner and wrong slides are rarer.

## 0.5.2 — 15 December 2026

- Fixed: **a song open in the editor shows Ask's changes** (and changes from another device) straight away, unless you're in the middle of an edit.
- Changed: **the Ask button opens and closes Ask**, and the panel slides in from the side.
- Fixed: the update notice shows its notes formatted, not with stray asterisks.
- Fixed: delete buttons could stay showing on rows the pointer had left.

## 0.5.1 — 15 December 2026

- Changed: **Ask shows what it's doing and for how long** ("Thinking… · 42 s"), says when it's taking longer than usual, and gives up on an answer after 2 minutes instead of spinning. Stop is labelled.
- New: **type while Ask is working.** Your message waits and sends when Ask finishes, or "Send now" stops Ask and sends it.
- New: **a failed Ask request shows a reference** to quote when reporting it.
- New: **the web app sends error reports** (what failed, never what you typed or your songs), on unless you turn them off under Account.
- New: **click a message** in Ask for its time and a Copy button. "3 files" opens into the list of files.

## 0.5.0 — 14 December 2026

- New: **Ask keeps your conversation** on this device, so it follows on from earlier requests and can look back at older ones. It stays when you sign out, kept apart for each person.
- New: **Delete all my data**, in Settings → Other (Account on the web): everything Church Slides keeps on this computer or browser, and your account too if you choose. You type "delete" to confirm.
- New: **Ask remembers how you do things** (how services are named, a leader's keys). Its notes are under Account, each with a delete.
- New: **"Undo these changes"** under an Ask request takes back what it changed, leaving anything someone has changed since.
- New: **two songs with the same title are told apart** in lists, by their writer or a line of their words: "Agnus Dei (Michael W. Smith)" and "Agnus Dei (Hallelujah)". Their titles don't change.
- New: **⌘Z undoes your last change to a service** (Ctrl+Z on Windows): moving or editing slides, a song's key, the order, songs and passages you added, and anything removed. Press it again to go further back. Typing in a box still undoes the typing.
- New: **the usual key.** Each song shows the key your team usually plays it in, learned from your last services, and a song added to a service starts in it. A song's page says where it's been played ("Played in A ×3 · G ×1"), and you can set the keys that work for your leaders, which the key picker lights up. "Chords written in" in the song editor only relabels the chart; Transpose… moves the chords.
- New: **right-click menus** on slides, songs, services and a service's outline, with the same actions as their buttons (long press on iPhone and iPad). Menus work from the keyboard too.
- New: **select several** slides or songs with ⌘-click or Shift-click (Ctrl on Windows). Delete removes them together and ⌘Z puts deleted slides back. Option/Alt with an arrow moves the selected slide.
- New: on a Mac, **File and Edit menus** with New Service, New Song and Find. On iPad with a keyboard, ⌘N, ⇧⌘N and ⌘F.
- New: **the AI pill checks your organization's AI** when a service opens, and says if it isn't ready (no key, allowance used up) while there's still time to fix it.
- Changed: small text on the operator screen is larger, and the app follows "Reduce motion". On iPhone and iPad, VoiceOver reads each new slide while following a service.
- Fixed: **fewer jumps to a part nobody is singing.** The AI looks ahead only to the next slide; it jumps elsewhere, to a chorus say, once it hears the band go there.
- New: **more keys.** During a service, 1–9 go to that slide of the song (1 is its first words), and ? on the operator screen lists the keys. On the computer, ⌘F (or /) jumps to the search and ⌘N makes a new song or service (Ctrl on Windows); Esc leaves the search.
- New: **search from the keyboard.** ↓ goes from a search into its results and Enter opens one, or adds it to a service at once. A new song or service starts with the cursor where you type first. Typing a passage like "ps 23" into a service's song search offers it from the Bible. While a search runs, the last results stay (dimmed) instead of a blank list or a "New text slide" to click by mistake.
- Changed: in a one-screen service, any key hides the bar at the bottom, and only moving the mouse brings it back. W no longer blanks to white (B does black). A request from another computer during a service waits for the end, and the Nearby button shows a dot meanwhile.
- Fixed: in a one-screen service, Esc now leaves full screen in the Mac and Windows apps, and F5 (a clicker's start button) goes back in. Ending the service leaves full screen too.
- Fixed: **Escape no longer ends a live service.** It only leaves full screen; the Exit or Stop presenting button ends the service.
- New: **presentation clickers work.** PageDown, PageUp and Space move the slides, "." blanks to black like B, and Home and End go to the first words and last slide of the song.
- New: **Ask on iPhone and iPad**. Type, speak, or photograph a list. A text chord sheet shared into the app can be added to the library. Ask asks before it deletes anything, and names what would be deleted.
- Fixed: on iPhone and iPad, stopping Ask stops it, and switching to another church doesn't keep the previous conversation.
- New: **pasting lyrics into a new song** splits them into slides. A repeated section becomes the chorus (written once, and sung again in the order), and lines that share a metre become the verses. A section that doesn't fit that metre becomes a bridge. A copyright line at the end is left off the slides.
- Fixed: in a minor key, 1 is the minor key's own tonic, on the phone and on the computer. Minor keys stay available after one is chosen. Number buttons in a minor key show which chords are minor or diminished.
- Changed: moving a song between a major and a minor key (G to Em) renames its key and keeps the chords as written. Between two major keys, or two minor keys, the chords move with it.
- Fixed: a service edited on two devices at once keeps both sets of items, in the same order everywhere, and an item removed on one stays removed. Saving an older copy no longer replaces the list someone else just saved. On iPhone and iPad, if someone changed a song while you were editing it, you choose whose changes to keep.
- Changed: on iPhone and iPad, a song's key in a service is set from the song as well as the list. A text slide shows its first line, and a passage or text slide can be corrected after it's added. A song's key stays unset until you choose it.
- Changed: chords are added from a palette under the words. Tapping a chord moves to the next word, and the same chord again does not repeat it until a new line. A song can be shown in numbers, and a song with no key stays in numbers until you pick one.
- New: on iPhone and iPad, create or edit a song’s words, slide order and credits. Tap a word to add, change or remove its chord without changing the slide. A word added or taken out after the chords were written leaves the other chords where they were. A chord in brackets, like (G), moves with the key.
- New: on iPhone and iPad, a song that isn't in the library yet can be written from a service's Add list, and is added to the service when saved. A new song whose title is already in the library says so.
- Changed: on iPhone and iPad, chords in the chord editor are coloured chips, as on the computer. A chord typed wrongly stays in the field with the problem shown beside it.
- Changed: on iPhone and iPad, a service can be deleted from its own … menu. A passage typed in the Bible list is added when you tap Done, not dropped.
- Fixed: on iPhone and iPad, a song whose words were edited on another device shows its chords on the new words. A very long song says it's too long to add chords to, instead of freezing.
- Fixed: on iPhone and iPad, the next service can be deleted like any other, and a song can have a service key even if it has no chord chart.
- Fixed: adding a whole Bible chapter on the phone now brings in its verses when the service opens on the slides computer.
- Changed: **one look across the app, the web and the phone**: the website's gold is the accent everywhere, a song's key is the same coloured badge everywhere, the sidebar says **Services** and **Songs** (it said Home and Library), and **Nearby** is one name for sharing with the computers around you.
- Changed: a service's date reads "Sun 6 Dec"; click it to change the day. Services with no date yet are listed under **Not dated yet** rather than Coming up.
- Changed: a service with only readings or text slides says **2 items** in the list, not "0 songs + 2 more".

- Changed: **Ask answers about three times sooner**: a question like "tell me about this week's setlist" went from about 20 seconds to about 7.
- Changed: **Ask's microphone on the web** uses your browser's own speech recognition where it has one (Chrome, Edge, Safari), so the words appear as you speak.
- Changed: **spoken requests, finding Bible verses and chord suggestions use your organization's AI**, which now runs on DeepInfra, and Ask's microphone uses Cloudflare. Groq is no longer used, and the setting for a Groq key of your own is gone. Without an organization, spoken requests use a model on this computer if one is installed.

## 0.4.1 — 3 December 2026

- Changed: **Display look** size, weight, line spacing and word spacing are now **sliders**, each with a dot at its default, folded under **Size and spacing**; ALL CAPS is one toggle. **Moving colour** gets a **tone** slider, from dark skies with white words (dusk, night sky, forest, northern lights) to light ones with dark words (morning mist, blue sky, sunset, golden hour). New typefaces **Rubik**, **Montserrat**, **Oswald** and **Bebas Neue** (always capitals); Cormorant Garamond, Radley, Times New Roman and Georgia are gone (a look that used one switches to the nearest kept face). Line and word spacing reach further, from lines and words just touching to a line and a half apart, and letters open and close with the words. New **Even out lines**: long lines split evenly instead of leaving one word dangling, passages are justified, and each slide's size and spacing are nudged a little so a song's slides sit at a similar width. The typeface is now a dropdown, and **Show all system fonts** lists every font on the computer (one that another computer doesn't have shows as Modern sans there).
- Changed: **Ask answers a list with bullets**, like the songs and keys in a service.
- Fixed: **photos in Ask** on macOS 10.15 and 11, where attaching one failed.

## 0.4.0 — 3 December 2026

- Fixed: **importing chord sheets**: a two-column sheet whose title spans both columns, or whose last part runs across the whole page, reads in the right order; a note to the band ("After Chorus 2nd Time:") isn't taken for words to sing; a medley sheet (two songs, each under its own name) is named after both, gets a section each and the key it starts in; a sheet whose words and chords are pictures, not text, now says so and what to download instead, rather than making an empty song.
- New: **Ask, the assistant**, in the app and on the web. Type or say what you want ("make next Sunday's service from last week's, with Amazing Grace in G"), take a photo of a handwritten song list, or drop in song files, and it does it, with a link to what it changed. It suggests keys from the ones you've played before, can merge duplicate songs, shows what it's doing as it goes, and asks before deleting or merging anything. For organizations whose plan includes it; choose Careful or Quick in Account.
- Removed: **charting chords by voice** in the song editor. It rarely placed chords well.
- New: **practise a service the way you'll play it.** A song in a service on the web opens the band screen's chart: move through the service's songs, try another key just for you, and see each song's order and credits. When the service is live, **Follow** switches to following it, at the slide on screen.
- Changed: the band page without a band link sends members to the web app, where they practise and follow the service in one place.
- Changed: **adding a song to a service from the search**: the **+** beside a song adds it in one click, and the search stays open for the next one. Clicking the row itself takes two clicks (the first shows "Click again to add"), so a double click no longer adds it twice. A song already in the service says **Duplicate song**.
- New: **more ways to style the lyrics** in Display look: ALL CAPS, line spacing, word spacing, and a **Moving colour** background of deep colours that drift very slowly.
- New: after an import, the Library **scrolls to the songs it brought in and marks them**, ready to check over. A new **Recently added** order lists the newest songs first.
- New: **listen online on Apple silicon Macs too.** Signed in to an organization whose plan includes it, Settings → AI → Listen online sends the service's audio to our speech server instead of listening on the Mac. It's off unless you turn it on; the Mac still listens on its own whenever the internet drops.
- Fixed: **when the speech server can't be reached, the first slide no longer waits.** The computer's own listening now starts from the beginning of what the server missed, so the opening line is heard.

## 0.3.2 — 28 November 2026

- New (preview): **listen online** on Windows and Intel Macs. Signed in to an organization whose plan includes it, the AI follows songs as well as it does on an Apple silicon Mac. The app asks once before any audio goes online; change it in Settings → AI. If the internet drops, the computer listens on its own until it's back.
- New: **the web song editor shows the slides** as the room will see them, the same cards as on the slides computer. Tap one to pick it and again to change it; split a long one with the scissors. Undo puts back a split or a deleted slide. "Edit as text" still edits the whole song at once.
- Changed: **a slide's buttons only work once you can see them.** Tap a slide to pick it; Duplicate and Delete are under "⋯". The song editor's "Raw text" button is now "Edit as text".
- Fixed: the section menu on a slide is no longer cut off, and long lines wrap while you type instead of running off the slide.
- Changed: **the web app has the slides computer's screens**: a service (the running order, every slide, and the same search with topics and filters), the song editor (tap a word to put a chord over it; set the key, tempo and order; it saves as you go), and the Songs and Services lists with their search and sorting. On a phone they show one thing at a time. Anyone whose role can't change something sees it to read.
- New: **import song files on the web**: PDF chord sheets, ChordPro, OnSong, OpenLyrics, OpenSong, SongSelect and text, with Import or by dropping them on Songs. You see what will happen before anything is saved.
- New: **a song's page on the web reads like the band screen**: intros and turnarounds, a capo, and text size, kept on each phone.
- New: **the team on the web**: on Account, owners and admins see the members, change roles, invite people and make band links.
- New: **Undo after removing something from a service**, with its key and slide edits. **A song's order for one service**: "Order" on a song in a service, like V1, C, V2, C. A Bible passage's reference can be corrected where it's shown. "Copy for the next service" is in a service's ⋯ menu on the slides computer too.
- Changed: with an organization's library open, the slides computer follows your role too: a set leader plans services but doesn't change songs.
- Fixed: a passage added on the web can't be edited before the slides computer fills in its verses, so its placeholder never reaches the screen. The song editor no longer loses an edit made just before leaving or while it was saving, or undoes a change another device made.
- New (preview): **Settings → Account says how to join** while accounts are being tried with a few churches.

## 0.3.1 — 26 November 2026

- New (preview): **Church Slides on the web.** At app.churchslides.app, from a phone or any computer, see your organization's songs with their chords, edit words, order and credits, and plan services (songs, keys, Bible passages, text slides). Changes show up on the slides computer, and theirs show up there. Presenting and chord editing stay in the app.
- New: **services have a date.** A new service is for the first Sunday that doesn't have one yet, and is named after it; a copy is for the week after. Home lists services coming up first, then past ones.
- New: **split a slide in two.** The scissors on a long slide (in a song or a service) cut it at the end of a sentence nearest the middle. Undo puts it back.
- New: **slide cards show the screen as the room sees it.** A slide too long for the screen says so on its card, with the scissors ready.
- Changed: the app says **service** everywhere (not "setlist"), and **Bible passage** for scripture, the same as on the web.
- Changed: deleting a song says which services have it, then takes it out of them.
- New (preview): **Settings → Account.** Sign in to your organization to share its songs and services with the web app and the rest of the team.
- New: signed in to an organization whose plan includes AI, spoken requests work with no Groq key of your own.

## 0.3.0 — 23 November 2026

- Changed: **the AI hears the band better and sooner** on Macs with Apple silicon. It uses a newer speech engine: on our test services the wrong slide was up a little less often, and 179 of 225 slide changes landed on time, up from 169. Its speech model is a bigger one-time download, about 2.2 GB.
- Changed: **live AI now needs a Mac with Apple silicon (M1 or newer) on macOS 14 or later.** On other computers, including Intel Macs and Windows, the AI is off and you present by hand, as always. The app says so before offering any download.
- Removed: **Groq's online speech** in Settings. Its free tier couldn't keep up with a service. Spoken requests still use a Groq key for now.
- Changed: the terms of use now say plainly that the app's own source code is under the MIT licence, which they don't limit, and the privacy page that a service's live audio stays on your computer.
- New: **the worship leader can stop a surprise song jump.** With nobody on the operator view, when the AI goes to a different song (not just the next one at the end of a song), the leader's screen shows "Going to …" and the words it heard for 3 seconds, with Go now and Stop. If nobody answers, it goes.

## 0.2.4 — 23 November 2026

- Fixed: **a song the band starts that isn't in the setlist is found again.** In Auto, the app now recognises it from your library, usually within a minute of singing, and adds it to the setlist. Before, this almost never happened.

## 0.2.3 — 18 November 2026

- Changed: **adding songs to a setlist no longer shuffles the list.** A song you add stays where it is, with a tick, so the next click lands on the song you meant. Click it again to add a reprise.
- Changed: **a new setlist you leave empty is tidied away** however you leave it, not only with the back button, so Home doesn't fill with empty "New setlist" entries.
- Changed: "Start from last service" is now **"Copy last service"**, so it doesn't read like "Continue last service".
- Changed: the projector's look has one name everywhere, **"Display look"** (it was "Lyrics style" in some places and "Display" in Settings). The look is now kept in the library too, so it travels with a library backup.
- Fixed: **the app could freeze when macOS asked for Keychain access** (after an update, for the online room's sign-in). It now waits for the answer without freezing, even mid-service.
- Fixed: the band page only connects to the official Church Slides servers and to http(s) addresses on your own network, so a crafted link can't point band members' screens somewhere else.

## 0.2.2 — 16 November 2026

- Fixed: **slides changing before the last line was sung.** The AI now waits to hear a slide's last words (or the next slide's first) before moving on. On the test services it left a slide early about a third as often, and the line being sung was off screen about a sixth less.
- Fixed: **a skipped slide in songs where one slide repeats another with an extra line** ("…we live for you" once, then twice). The AI treated the longer one as a different place and jumped ahead; it now keeps the slide that comes next in order.
- Fixed: **jumping back to the first slide near the end of a song.** In songs that end on a short repeated line, the AI expected the first slide to come after the last full one; it now expects the band to repeat it or go back to an earlier slide.
- Fixed: **a song's first words coming up late** (Apple-silicon Macs). The first slide used to appear about 5 seconds after the band started singing; while a band is playing the AI now puts it up as soon as it clearly hears a line of the song. On 20 test songs the first words came up about a second and a half sooner.

## 0.2.1 — 12 November 2026

- New: **"Fits next" on the leader's band screen.** The song picker suggests up to three library songs that would sit well after the one being played: close key (the key it's being played in), similar tempo, same time signature, each with the reason. A song that fits better moved a little is offered moved ("Play in E (+2)"), and adding it keeps that key for the service.
- Fixed: **band members joining online got the old band screen after an app update** (no Invite button, the song strip not following along). Opening the online room now updates your online relay first, when the app has a newer one.

## 0.2.0 — 10 November 2026

- New: **slides change sooner while the band plays** (Apple-silicon Macs). The AI now listens for the first words of the next line and moves as soon as it hears them. On 20 test songs it put up the wrong slide about a sixth less often. It only does this while a band is playing, never moves off a blank slide, and never jumps back to the slide before.
- New: **Assist on slower computers.** A computer too slow for "Change slides for me" can still use Assist: the AI watches and suggests, and the operator clicks. The AI check in Settings says which a computer can do. Computers checked before are checked again.
- Fixed: **fewer false slide changes during talking.** Over 4 hours of sermons and announcements the AI used to change slides 21 times by mistake; now it doesn't. When no band is playing it needs to hear a song's own words before moving to it, and it blanks the screen if a song it chose isn't then heard.
- New: **readings follow the reader** (Apple-silicon Macs). A Bible passage read aloud scrolls as it's read, a few words behind the reader, and stops near a pause. A long passage asked for during the service ("all of John 3") becomes a reading in the service, a screen at a time, and "next verse" moves through it.
- New: **share a whole library** with another computer on the same network, chords included. You see a summary first (new, already here, different) and choose once for every song whose words differ. The send/get panel shows a short network code: computers showing the same code are on the same Wi-Fi.
- New: **invite band members from the stage.** The band screen has an Invite button with a QR code of the band link (never the leader's link).
- New: **get a setlist from another computer on Home**, without opening a setlist first.
- New: **Screens… in the operator menu** (with more than one display): move the audience and band screens between displays, mark a display "Don't use", and see which display is which. The app remembers it for next time.
- Changed: the leader's song strip slides along to the current song at each song change.
- Changed: going from Assist to "Change slides for me" starts from the slide on screen, not the AI's own guess.
- New: **drop song files on Home or a setlist**, not only the Library. Dropped on a setlist, the songs are also added to the end of that service.
- Fixed: **the AI could lose track of the screen.** After an operator click, a spoken request, or a move the app didn't make, it could sit a slide behind or think a different song was up. Editing the setlist mid-service could make it jump to another song on a couple of stray words. It now goes by what the screen really shows.
- Fixed: **after a click, the AI really does wait.** It used to time its 5-second pause from its own last move, so it could move again a second after the operator.
- Fixed: on Intel Macs and Windows, the screen could step back a slide 16 seconds into an instrumental break.
- Fixed: one failed speech pass on Intel Macs and Windows ended live AI for the rest of the service; now it's skipped. One bad number from the music follower can no longer send the screen to a song's blank slide.
- Fixed: a slide change no longer waits for a spoken request to be understood first.
- Changed: **with the AI off, it really is off**: no listening for chords or next lines in the background.
- Security: **only Church Slides can talk to its AI engine.** A web page open on the same computer could have sent it commands, including deleting a folder.
- Security: the band leader PIN can no longer be guessed by trying them all. After 5 wrong PINs a device waits 5 minutes.
- Fixed: **a section written twice showed twice over.** A song with no slide order and two [Chorus] blocks showed every chorus slide at each block (4 where 2 were written). In one church's library, 53 of 311 songs were affected.
- Fixed: chord sheet PDFs with a slash chord over a minor chord (G#m7/D#m), lines of only "N.C.", or a third heading line came in with chord names in the words or an extra slide.
- Changed: AI assistants connected to Church Slides can look up many songs at once, find chord sheets by file name, and build a setlist with each song's key.

## 0.1.0 — 27 October 2026

- Changed: **one Import menu.** Presentation apps found on this computer are listed at the top ("From ProPresenter"), followed by song files, a folder and hymns. Choosing an app reads it straight away.
- Changed: **a summary before anything is imported**: how many new songs, chords added, songs already in your library, repeat copies skipped and services, with one Import button. The song-by-song list is still there to open. Only the 8 most recent services come in unless you tick the box for older ones.
- Fixed: closing the preview of a very large import (thousands of songs) could hang for several seconds.
- New: **a file the app can't read now says so**, with a link to the formats it does read and a way to have an AI assistant read it instead. With error reports on, a short report of the file's type is sent (its kind and size — never its name or contents); otherwise a button lets you send a note to the developers.
## 0.0.12 — 27 October 2026

- New: **bring your songs from another app.** Library → Import → From another app… finds ProPresenter, OpenLP, FreeShow or OpenSong on this computer and brings in their songs, and their setlists as services, after you say yes. Exported files work too: ProPresenter `.pro` and `.proplaylist`, and OpenLP service files (`.osz`). New installs with an almost empty library are offered this once. Nothing is uploaded, and the other app's files are only read, never changed.
- New: **a different key for one service.** Click a song's key in the setlist or during the service and pick the key you're playing it in this time. The band and leader screens show the chords in that key; the song in your library, and other services, keep theirs. When the worship leader changes key from their screen, it's kept with the setlist too.
- Fixed: **chord sheets imported with the wrong section names.** SongSelect sheets with "Chorus 1A / 1B" came in as "Other", a sung interlude came in as "Instrumental", and a hymn with no headings became one long verse. They now come in as chorus, tag and verses 1, 2, 3, with a repeated chorus written once.
- Changed: **adding chords to a song with plain "verse 1, verse 2…" names** (from a slide export) now names its sections from the chord sheet — chorus, bridge and so on — while keeping your words and slide breaks.
- Fixed: some PDF chord sheets lost the letters "fi", "fl" and "ff" ("di erent", "re ection"), and a sheet whose CCLI number belonged to another song in your library added its chords to that song instead of the one with the same title.

## 0.0.11 — 26 October 2026

- Changed: **the AI changes slides sooner.** It now moves to the next slide while the band is singing the last line of the current one, so the words are up before they're sung, and it no longer flicks back and forth between two slides at the end of a verse.
- Fixed: **talking near the microphone could move the slides.** Conversation while a song was on screen (between songs, or before the band starts) sometimes made the AI jump to another slide or start the song early. It now holds the slide until the song's words are actually sung.
- Changed: **one style for everything on screen.** A Bible passage now looks like the lyrics (same colours, typeface and size) instead of having its own position, size and font settings. To give scripture a different look, use **Override default style** in Settings → Scripture; **Use default style** puts it back. And any song or passage in a setlist can have its own style for that service: click the palette icon beside it.
- New: **a redesigned chord editor.** Chords sit above the words, the way a chord sheet is written, instead of in `[G]` brackets inside them. Click any word on a slide to give it a chord from the song's key, drag a chord to a different syllable, add a passing chord, or hold a chord for extra bars at the end of a line. Pick the key from a colour-coded picker, switch between letters and Nashville numbers, and transpose in one step.
- New: **Fill from PDF** in the song editor reads a chord sheet (including SongSelect PDFs) or a lead sheet straight onto the song.
- New: **Suggest** in the song editor offers the chords it can work out — a second chorus that matches the first, a typo in a chord name, a slide that should be split — and, while you chart, a faded preview of the next chord that Tab accepts.
- New: with a Groq key saved (Settings → AI), a **Voice** button in the song editor lets you chart by speaking ("the verses are 1 4 5 1, hold the 5 for two bars at the end of the chorus"). It sends your recording and the song's words and chords to Groq, and doesn't appear without a key.
- New: **search your library by topic, occasion or key.** The same search box now understands "songs about victory in Jesus", "good songs for Easter that we haven't played in the last 3 services" or "hymns in the key of E about the blood of Jesus", in the library and when adding songs to a setlist. Each song shows the lines that matched, and what the search understood appears as small tags you can remove. It also understands who wrote a song ("songs by Chris Tomlin", "songs from Bethel"), a CCLI number, "new songs", tempo ("fast songs", "slow songs", "around 72 bpm"), time signature ("songs in 6/8") and what sits well next to a song ("songs that fit with How Great Thou Art" finds ones in a nearby key, at a similar tempo and in the same time). It runs on your computer, without the internet. Searching for a title or a line of lyrics works exactly as before.
- New: the song editor has **tempo and time signature** next to the key, so fast, slow and 6/8 searches can find the songs you've filled in. Songs imported from ChordPro, OnSong or SongSelect files bring theirs with them.
- Fixed: searching for a title with a comma in a number, like "10,000 Reasons", found nothing.
- Changed: **a setlist is one screen before and during the service.** The songs are on the left, every slide in the middle and the song library and Scripture on the right, and Start service keeps the same layout. Arrow keys move between slides, Enter edits one, and hovering a slide offers edit, duplicate, delete and drag.
- Changed: **Home** can search your setlists, by name or by a song in them, shows them all on request, and lets you delete one. Dates older than a week read "Jun 9".
- Changed: section names (verse, chorus, bridge…) and song keys have their own colours throughout, and checkboxes, sliders and menus look the same on every Mac, iPad and PC.
- Fixed: a setlist made with New setlist and left straight away with no songs is removed, so Home doesn't fill with empty ones — but one you named is kept.
- Fixed: the app's memory grew by about 50 MB each time a service was stopped and started again, on Windows and Mac alike, and it was never given back until the app was closed. Long days with many starts and stops (rehearsal, then two services) no longer creep upwards.

## 0.0.10 — 18 October 2026

- New: **AI assist**, a third way to run the AI in the operator view. You change the slides; the AI listens, and when the band has gone somewhere the screen hasn't followed, the slide they're on glows yellow. If it's scrolled out of sight, a note at the bottom says what they're singing, with **Go**, **×** to dismiss it, and **Something else** for other places the band might be. A lighter, quicker glow means the next slide is due. Choose Assist, Auto or off from the AI button; the operator view now starts in Assist.
- New: a big **Show Blank Slide** button at the bottom of the song list in the operator view, replacing the small Blank button. Clicking a slide or using the arrow keys takes the blank down again.
- New: the screen **blanks by itself while nobody is singing** (prayer, talking, long silences) when the AI is changing the slides, and comes back when the singing does. Your own Blank always wins, and a Bible passage you've put up stays up.
- New: **spoken requests**. While the AI is on, the worship leader can say "go to the chorus" or "let's sing Way Maker" and the slides follow, including songs that aren't in the setlist yet. It turns on by itself once you save a free Groq key (Settings → AI), the same key as Groq's online speech, and needs the internet during the service. It waits for the end of the sentence before acting, and doesn't mistake a song title in the lyrics being sung for a request.
- New: **put a Bible passage on screen** during a service, from the operator view's new Scripture tab, or by asking out loud ("bring up John 3:16") with spoken requests on. Download any of about 110 public-domain translations, or import your church's own Bible file, in Settings → Scripture, where you also choose how passages look.
- New: **hymns**. A new library starts with four complete hymns, and you can add more from the Open Hymnal under Library → Import, each with its copyright status shown before you add it.
- New: **Settings has separate pages** (Audio, AI, Display, Scripture, Other), and the "Turn on AI" button beside Start service now tells you before the service whether the AI is ready, and what's missing if it isn't.
- New: the AI's health is shown during a service: a small tick or cross in the corner on a single screen, and a note under the header in the operator view when something's wrong.
- New: Settings → Other → **Open-source licences** lists the open-source software the app is built with.
- Changed: the lyrics display choice (Automatic, Slides, Scrolling) now lives in the **Display look** dialog with the colours and fonts, and **Band screens** has moved into the ⋯ menu.
- Fixed: after a song was added to the setlist during a service, a line from another song could switch the screen to it.
- Fixed: if the AI engine stopped and restarted during a service, the screen never reconnected to it and the AI stayed off. It now reconnects within a second.
- Fixed: the AI was too quick to switch to another song on a phrase two songs share.

## 0.0.9 — 15 October 2026

- New: **Send feedback**, in the sidebar and in Settings. Report a problem, suggest an idea, or say what worked well, and it goes straight to the developer. You can include the app's recent log with a problem, and if you're offline you can send it by email instead.
- New: Settings → **Privacy** brings together everything the app sends, each with its own switch. The app asks once whether you'd like to share usage statistics that don't say who you are, such as how long services run, how often the AI changed the slides, and which app version and system you're on; nothing is shared unless you say yes. The details are on the website's new privacy page.
- Changed: the app no longer records services unless you ask it to. Recording has moved to Settings → Developer tools, explains what it captures before it starts, shows **Recording** on the operator screen while it's on, and deletes recordings after 30 days (you can choose). If an earlier version was recording for you, it has stopped; any recordings it made are deleted after 30 days.
- New: **terms of use** on the website, and Settings → Privacy can ask for your data to be deleted in one click.
- New on Intel Macs and Windows: live AI now follows the songs the way it does on Apple-silicon Macs, scoring what the band sings against every line of the song. In our tests it was within about 7% of an Apple-silicon Mac's accuracy. It needs the AI's speech models (about 626 MB, downloaded once) and a quick check, the first time, that this computer can keep up (about half a minute).
- Changed: on a computer too slow to follow the band well, live AI is no longer offered, and the home screen says so before the service, instead of the AI falling behind during it. If you close other apps or plug the computer in, Settings → "AI that follows the songs" → Check again runs the check again. Presenting by hand works as always.
- The AI's chord listening now takes about half the computer's effort it used to.
- Changed: the app now asks once about error reports, alongside usage statistics, before sending any. Error reports start ticked and usage statistics unticked, and you can change either in Settings → Privacy. Error reports also no longer include people's names from device names, such as "Sarah's AirPods".

## 0.0.8 — 14 October 2026

- Fixed: the first line the band sang in a service could take a second or two longer to be picked up, while the AI loaded its pronunciation dictionary. That now happens when the service starts.
- When a song has the same words on more than one slide (Reckless Love's chorus ends on its opening line, say), the AI now shows the one the band is actually at, instead of always the first: in our tests the time spent on the wrong copy fell by about a third, and Reckless Love's went to none.
- If the AI falls behind because the computer is saving power (Low Power Mode, or a nearly flat battery, which slows a Mac down even once it's plugged in), it now says so and what to do, instead of suggesting a faster computer.
- The AI's speech model is now kept in Church Slides' own folder, with your library, instead of a folder shared with other apps, so removing the app's data removes it too. A model you've already downloaded is moved across the first time this version starts, so nothing downloads twice.
- Closing the operator window now quits the app, closing the projector screen and any band screens with it. Before, the projector screen stayed up with nothing to close it from.
- On a new computer, audio setup now downloads the AI's speech model straight away (it says so first, with its size), and the home screen shows how far the download has got, or a Download button if it hasn't happened yet. Before, nothing mentioned it until a service started, and live AI just waited.

## 0.0.7 — 13 October 2026

- Fixed: with Groq's online speech, the AI could stop following partway through a service (often just after it moved to a new song). The app asked Groq for more than its free plan allows, so most requests were turned away. It now keeps within Groq's limit, and if Groq turns requests away anyway, the AI status says so and suggests switching to speech on this computer.
- Fixed: the update download bar ran backwards at first, and didn't keep up with the percentage beside it.
- Dropdown menus now look the same on every Mac, instead of a grey gradient on newer versions of macOS.

## 0.0.6 — 13 October 2026

- When something goes wrong, the app sends an error report to the developers so it can be fixed: what went wrong, this computer's model and the app's recent log. Never audio, or anything said into the microphone. Turn it off, or add a contact so we can follow up, in Settings → Error reports.
- The app now keeps a log. If something goes wrong, Settings → Developer tools → Save diagnostics puts a file in your Downloads folder that you can email to us.
- Fixed: the first time the AI downloaded its speech model, the rest of the app could stop getting answers from the AI engine. Settings showed no audio devices, or stayed on "Checking…" until the app was restarted. Downloads now show how far they've got, and a download cut off halfway is no longer mistaken for a finished one.
- If the AI can't start for a service (a microphone that won't open, say), the status pill now says so, with the reason and a retry, instead of "AI: starting" for the whole service.
- A microphone or audio interface plugged in after the app started now shows up in Settings without restarting.
- Fixed: on Apple silicon Macs, 0.0.5's speech recognition didn't actually run on the graphics chip, so it used more of the processor and a less accurate model than intended. It does now.
- Lead sheets: import a song's lead sheet PDF (from SongSelect, say) in the import window, and it's attached to the matching song in your library.
- On Apple silicon Macs with macOS 14 or later, using the built-in speech recognition (not Groq's online speech), the AI now follows every song in the setlist by its music as well as its words: in our tests it showed the wrong slide about half as often, stays on the blank slide until the singing starts, and no longer flicks back and forth between lines that sound alike. A song with a lead sheet, or one the AI has heard at past services, is followed better still.
- On those Macs, the AI also learns how your band plays each song (the order you sing the parts in, and how long each line lasts) from the services it follows, and uses that the next time the song comes up. What it learns is kept on this computer, beside your song library.
- On those Macs, when the band starts a different song from the setlist than the one on screen, the AI now notices as soon as the new song's opening line is sung, and moves to it.
- On those Macs, in scrolling (overhead-projector) mode, the lyrics now move with the AI's new music-and-words following, so the column keeps pace with the band.
- On those Macs, when the band repeats a chorus or a tag line more times than the slides show, the AI now expects it and stays put, instead of jumping ahead to the next slide: in our tests King Of My Heart's repeated chorus showed the wrong slide half as often.
- The recording inspector shows the music under the waveform: the chords and the melody's pitch, which now come with the app.

## 0.0.5 — 2 October 2026

- On Apple silicon Macs with macOS 14 or later, the AI's speech recognition now runs on the graphics chip: in our tests about a fourteenth of the processor it used before, with a more accurate speech model, and no audio missed.
- If this computer may be too slow for the AI to keep up, the app says so when you switch the AI on (and if it starts falling behind), and suggests Groq's online speech instead.
- An experimental Windows version, for Windows 10 and 11 (64-bit).
- Each release now shows how the AI engine performed in its build tests (CPU, memory, speed and slide timing) on this page.
- Lyrics and recordings save correctly on Windows whatever characters they contain.

## 0.0.4 — 2 October 2026

- The app now tells you when a new version is out, and can update itself and restart with one click.
- Band screens over the internet, through your church's own Cloudflare account, for musicians who aren't on the church Wi-Fi.
- The online band room keeps the same links and QR codes from one service to the next, so the band can bookmark it. "Make new links" replaces them if one gets shared too widely.
- The band leader can move the whole band to another key from the band screen, and each musician can set their own capo.
- Band screens can open on this computer's own monitors.
- One Start button that picks the right way to present for the screens you have connected.
- New setlists are named after the date of the service.
- A new stained-glass logo and app icon.
- A tidier Settings page, with setup you only do once tucked away.

## 0.0.3 — 30 September 2026

- Send a setlist from one operator's laptop to another's over the local network.

## 0.0.2 — 30 September 2026

- Each song's key is shown in its own colour on the leader sheets.
- Features that aren't ready yet (scripture and spoken requests) are hidden.

## 0.0.1 — 30 September 2026

- First preview release: slides that follow the band, a song library and setlists, operator and projector screens, band screens with chord charts, and display looks including a scrolling overhead-projector mode.
