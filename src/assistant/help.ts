/**
 * How to do things in the app, for Ask's `help` tool
 * (docs/roadmap/ASSISTANT_NEXT.md, section 5). Written by hand from the
 * screens, in their own words: when a button is renamed or moved, change it
 * here (askJobs.test.tsx checks the names in **bold** still exist).
 */

export interface HelpTopic {
  title: string;
  /** Words people use for it, beyond the title. */
  about: string;
  /** Short: the steps, then only what trips people up. */
  text: string;
  /** Instead, in the web app (a phone too), where it's done differently or not at all. */
  web?: string;
}

const SLIDES_COMPUTER = "Not in the web app: on the slides computer (the desktop app),";

export const HELP: Record<string, HelpTopic> = {
  start_service: {
    title: "Starting a service and the screens",
    about: "present projector second screen audience operator full screen one screen displays monitor begin show slides",
    text: `Open the service and press **Start service**. With a projector or second screen connected, the slides go there and this screen has the controls. The arrow beside it, **Other ways to start**, chooses one screen or two. If the wrong display shows the slides, open **Screens…** in the service's "⋯" menu.`,
    web: `${SLIDES_COMPUTER} open the service and press **Start service**. What's planned here shows up there by itself.`,
  },
  live_keys: {
    title: "Keys and clickers while presenting",
    about: "keyboard shortcut arrow space blank black next previous clicker remote",
    text: `Left and right arrows, Space, Page Up/Down and clickers move the slides; up and down go to the song before or after. 1 to 9 jump to a slide of the song. B or "." blanks the screen (or press **Show Blank Slide**). Esc leaves full screen. "?" lists them all.`,
    web: `${SLIDES_COMPUTER} the left and right arrows, Space and clickers move the slides, and B blanks the screen. "?" there lists them all.`,
  },
  band_screens: {
    title: "Band and leader screens on phones and tablets",
    about: "ipad tablet phone qr code link musicians chords singers leader follow wifi stage",
    text: `Open the service, then "⋯" and **Band screens…**. Phones and tablets on the same Wi-Fi scan the code, and show lyrics and chords that follow the slides. The leader's link can also change slides, so give it only to whoever leads.
To use them from anywhere: signed in, the same panel makes a **Band link** and a **Leader link**. Each device opens one once and follows every service after that.`,
    web: `Under **Account**, in the team section, make a **Band link** (or a **Leader link**, which can also change slides) and open it once on each phone or tablet. It shows lyrics and chords that follow the slides, for every service from the organization's library.
For a code to scan on the building's Wi-Fi: on the slides computer, open the service, then "⋯" and **Band screens…**.`,
  },
  team: {
    title: "Adding people to the organization",
    about: "invite email member role operator set leader admin join church computer share account sign in",
    text: `In Settings, then **Account**, an owner or admin types their address in **Add someone by email** and picks a role. They're in when they sign in with that address. Or make an **Invite link** to send. Someone who was sent a link uses **Join with an invite** there.`,
    web: `Under **Account**, an owner or admin types their address in **Add someone by email** and picks a role. They're in when they sign in with that address. Or make an **Invite link** to send, which they just open.`,
  },
  import_songs: {
    title: "Bringing songs in",
    about: "import upload pdf chordpro propresenter openlp songselect file folder library export backup hymns add song",
    text: `Drop song files on Ask or on the library: PDF chord sheets, ChordPro, OnSong, SongSelect, OpenLyrics, OpenSong, OpenLP or FreeShow. A scanned PDF can't be read.
The library's **Import** also takes a whole folder, a ProPresenter export or a Church Slides backup, and has **Hymns from the Open Hymnal…**. **Export library…** saves every song in one file.`,
    web: `Add song files to Ask with the paperclip, or press **Import** on the Songs page: PDF chord sheets, ChordPro, OnSong, SongSelect, OpenLyrics or OpenSong. A scanned PDF can't be read.
A whole folder, a ProPresenter export or a backup goes in on the slides computer: the library's **Import** there.`,
  },
  chords_and_keys: {
    title: "Chords, keys and transposing",
    about: "chord chart transpose capo key change capo nashville number sharps flats suggest edit",
    text: `For one service only: change the key on the song in that service. The library song stays as it is.
To put chords in: open the song, press **Edit song** (the pencil), then **Show chords**, and click or tap a word. **Suggest** there offers chords. **Keys that work** keeps the range that suits your leaders. Ask can set keys and fix words, but can't place chords.`,
  },
  ai_following: {
    title: "The AI that changes the slides",
    about: "ai listen follow automatic microphone audio input singing not working wrong slide assist pill",
    text: `Choose the microphone or line-in under Settings, then **Audio**, and press **Test input** to check it hears. A direct feed of the vocals from the sound desk works far better than a laptop microphone. Settings, then **AI**, has **Use the AI in services**; during a service the AI button switches it on or off. If it goes to the wrong slide, just move the slide: it carries on from there.
Macs with Apple silicon run it themselves; other computers can **Listen online** when the organization's plan includes it.`,
    web: `${SLIDES_COMPUTER} choose the microphone under Settings, then **Audio**, and press **Test input**. Settings, then **AI**, has **Use the AI in services**. If it goes to the wrong slide, whoever runs the slides just moves it: it carries on from there.`,
  },
  spoken_requests: {
    title: "Asking for slides out loud in a service",
    about: "voice command spoken say go to chorus verse bible talk",
    text: `Turn on **Act on spoken requests** (Settings, then **AI**). Then someone near the microphone can say "go to the chorus", "let's sing" and a song's name, or "bring up John 3:16". The computer must be signed in to an organization and online.`,
    web: `${SLIDES_COMPUTER} turn on **Act on spoken requests** (Settings, then **AI**). Then someone near its microphone can say "go to the chorus", "let's sing" and a song's name, or "bring up John 3:16".`,
  },
  scripture: {
    title: "Bible passages and text slides",
    about: "bible verse reading translation niv esv announcement sermon points text slide",
    text: `In a service, press **Add a Bible passage** and type a reference such as John 3:16-17. **Text slides** hold announcements or sermon points. Settings, then **Bible**, has the translations: download a public-domain one, or **Import a Bible file…** your church owns.`,
    web: `In a service, press **Add a Bible passage** and type a reference such as John 3:16-17: the slides computer fills in the verses. Or paste the text with its copyright line. **Text slides** hold announcements or sermon points. Translations are added on the slides computer.`,
  },
  look: {
    title: "How the slides look",
    about: "font size colour background theme style bigger text typeface",
    text: `Settings, then **Display look** (or "⋯", **Display look…** in a service): colours, typeface, size, weight and spacing. **Style** on one song or passage in a service changes only that one.`,
    web: `${SLIDES_COMPUTER} Settings, then **Display look**, has colours, typeface, size, weight and spacing. **Style** on one song in a service changes only that one.`,
  },
  service_order: {
    title: "Changing a song for one service",
    about: "order repeat chorus skip verse arrangement edit slides only this week copy service date",
    text: `In the service, change the song's order line (like V1, C, V2, C) or its slides: only that service changes, not the library song. Drag items to reorder them. "⋯" has **Copy for the next service**.`,
  },
  practice: {
    title: "Practising at home",
    about: "practise rehearse listen scroll chart web phone capo learn",
    text: `Open app.churchslides.app or the iPhone app, then a song or a service: the chart is in the key it's played in. **Listen** scrolls it as you sing, where the organization's plan includes it. If you scroll by hand, **Follow** picks it back up.`,
    web: `Open a song or a service here: the chart is in the key it's played in. **Listen** scrolls it as you sing, where the organization's plan includes it. If you scroll by hand, **Follow** picks it back up.`,
  },
  other_computer: {
    title: "Moving a service or library to another computer",
    about: "sync send transfer usb copy laptop share second computer",
    text: `Sign both computers in to the same organization: they share its library by themselves. Without an account, on the same network: "⋯", then **Send or get a service…** in a service. **Export library…** in the library saves everything to one file to carry across.`,
    web: `Sign the other computer in to the same organization: everything here shows up there by itself.`,
  },
  library_choice: {
    title: "The organization's library and this computer's own",
    about: "missing songs switch library empty gone where are my songs",
    text: `Songs missing? Check which library is open: its name is at the top of the sidebar, and pressing it switches between the organization's and this computer's own. Signing in opens the organization's; the computer's own songs stay.`,
    web: `The web app shows the organization's library. Songs kept only on the slides computer, in its own library, aren't here. In more than one organization? **Account** has **Switch organization**.`,
  },
  ask_and_privacy: {
    title: "Ask itself: undo, notes and privacy",
    about: "undo remember forget delete history privacy data stored model",
    text: `**Undo these changes** under a request takes back what Ask changed, for a week. It can't bring back a song or service Ask deleted, or two songs it merged, and new songs it imported stay.
What Ask remembers is under **Account**, each note with a delete. Conversations, notes and the text of song sheets are kept on this device, not on our server. To answer, what you ask, your notes, the last few requests, and the songs, photos and documents Ask reads go through our server to DeepInfra, which runs the AI. What you say with the microphone goes through our server to Cloudflare, which turns it into words. **Delete all my data** removes them.`,
  },
};

/** The topic that fits a question best, as it's done in `app` (and the next
 * one, when it's close); or the list when none does. */
export function help(question: string, app: "desktop" | "web" = "desktop"): string {
  const words = question.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !COMMON.has(w));
  const stem = (w: string) => w.replace(/(?:ing|ies|es|s|ed)$/, "");
  const topics = Object.entries(HELP).map(([id, t]) => ({ t, head: `${id} ${t.title}`.toLowerCase(), about: t.about.toLowerCase(), text: t.text.toLowerCase() }));
  const score = new Map(topics.map(({ t }) => [t, 0]));
  for (const w of words.map(stem).filter((x) => x.length > 1)) {
    // A word in most topics ("song", "screen") says little about which.
    const rare = 1 / Math.max(1, topics.filter((x) => `${x.head} ${x.about} ${x.text}`.includes(w)).length);
    for (const x of topics) score.set(x.t, score.get(x.t)! + rare * ((x.head.includes(w) ? 3 : 0) + (x.about.includes(w) ? 2 : 0) + (x.text.includes(w) ? 1 : 0)));
  }
  const scored = topics.map(({ t }) => ({ t, score: score.get(t)! }));
  const best = scored.filter((s) => s.score > 0.2).sort((a, b) => b.score - a.score).filter((s, i, all) => i === 0 || (i === 1 && s.score > all[0]!.score * 0.6));
  if (!best.length) return `Nothing in the help fits that. It covers:\n${Object.values(HELP).map((t) => `- ${t.title}`).join("\n")}\nIf none of these is it, say you don't know: don't guess at a button or setting.`;
  const texts = best.map(({ t }) => `${t.title}\n${((app === "web" && t.web) || t.text).replace(/\*\*/g, "")}`).join("\n\n");
  return `${texts}\n\n(They're using the ${app === "web" ? "web app, perhaps on a phone" : "desktop app"}. Give only the steps that answer the question.)`;
}

const COMMON = new Set("the and for how what where when can does with from this that you your get use app church slides want need make please into our have are not".split(" "));
