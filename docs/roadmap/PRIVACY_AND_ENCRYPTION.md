# Privacy and encryption

**Status (2026-12-31):** agreed as a direction, only the wording in step 1 started. Each step
needs its own approved user story before code
([CONTRIBUTING](../../CONTRIBUTING.md#process)).

## User story

> As a church leader who is wary of AI, or of technology in general, I want
> to know in one glance what leaves our building, and to be able to say
> "nothing", so I can use Church Slides without having to take it on trust.

Much of this is true already: the app needs no account, follows the band on
a Mac with an Apple chip without the internet, and is open source. This work
closes the gaps, then says so plainly.

## 1. Make what we say exactly true

First, because every later promise rests on it.

- **Spoken requests.** They turn on by themselves when a computer signs in to
  an organization with AI, and can be turned off in Settings. Any one of a list of common words ("let", "go",
  "John") sends the last few seconds of speech, as text, to the hosted model.
  Replayed over 265 minutes of sermons and meetings, 3,388 utterances passed
  that gate
  ([SPOKEN_REQUESTS_2026_12](../research/SPOKEN_REQUESTS_2026_12.md)). Make
  it a choice, narrow what's sent, or both (see the open questions).
- **The first question the app asks** said songs, services and audio "stay on
  this computer either way". Reworded 2026-12-31 to say when they leave it.
- **Error reports.** `SECURITY.md` called them opt-in; since 2026-12-31 it says
  what happens. Still to decide: whether the box should start ticked, and
  whether the web app should ask.
- **Deleted songs and services** stay on the server while the organization
  exists. Remove them for good after a set time, long enough for a computer
  that has been offline to hear about the deletion.
- **The models.** Name the hosted and on-device models, who made them and
  where they run, on the privacy page.

## 2. Say it simply

- A short table at the top of the privacy page: what leaves the building with
  no account, with an account, and when listening online.
- On the homepage: that the listening happens on the computer (Apple chip),
  that it works without the AI, and that the code is open.
- What the AI does and doesn't do: it finds the place in songs the church
  chose. It doesn't write sermons or prayers, or interpret Scripture. Give
  Ask the same rule.

## 3. Private mode

One choice that turns off everything that sends, announces or keeps more
than a service needs:

| Off in private mode | Today |
| --- | --- |
| Accounts, sharing a library, Ask, spoken requests, listening online | Need an account |
| Error reports and usage statistics | Asked at first launch |
| Update checks | At every launch, then daily |
| Announcing this computer on the local network | Whenever the app is open |
| Words sung or said, in the app's log | Some lines, up to 20 MB of log in all |
| The history of what was sung when | Kept |

Things a person asks for by hand (downloading the speech model or a Bible,
checking for an update) still work, and say that they use the internet.

It's one switch, not six: a deliberate exception to "defaults over
settings" ([PRODUCT_PRINCIPLES](../PRODUCT_PRINCIPLES.md)). A test should
prove it: run a whole service in private mode and fail on any connection
that leaves the computer.

## 4. Encryption on the computer

The library, settings and logs are ordinary files, protected only by the
computer's own login and disk encryption.

- **Encrypt the library** with a key in the system keychain, and offer a
  passphrase as well. The shell, the AI engine and the MCP server each open
  `library.db`, so all three need the key.
- **Losing the passphrase loses the library.** Say so before it's set, and
  offer an export.
- **Measure it.** Opening, search and a service's timing mustn't get worse.

## 5. Encryption on the local network

Band screens and sharing between computers use plain HTTP, so someone on the
same Wi-Fi could read them. Browsers warn about certificates they don't know,
so this needs a design first: perhaps encrypting the messages with a key
carried in the QR code. A page loaded over plain HTTP can't use the browser's
own encryption, and could be altered on its way, so settle that first.

## 6. A shared library we can't read

End-to-end encryption: the church's devices hold the key and our server keeps
only what it can't open. Later, and only if churches ask, because it costs a
lot:

- Ask on the web and assistants connected through our server read the library
  there, so they'd stop working or need rebuilding on the device.
- Merging two people's changes, adding a device, removing a person and
  recovering a lost key all need designs.
- It wouldn't hide email addresses, names or who belongs to which
  organization. Only having no account does that.

## Open questions

1. Spoken requests: off until chosen, a wake phrase, or a talk button
   ([INPUTS](INPUTS.md))? The suggestion is off until chosen.
2. Is private mode offered at first launch, or only in Settings?
3. How long should the server keep something deleted?

## What we don't claim

None of this makes the app safe to use where being found with it is
dangerous. Nobody independent has reviewed it for that, and the site and help
shouldn't suggest otherwise.
