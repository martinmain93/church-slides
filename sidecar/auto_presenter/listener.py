"""One person practising, followed: the engine in a process of its own, fed
through its standard input (docs/roadmap/PRACTICE_LISTENING.md).

The engine keeps one session per process (`server_state._state`), so the
speech server starts one of these for each listener rather than one engine
following several people. It's the desktop's engine unchanged, set up as on a
computer that can't listen for itself: words, line scores and phones come
from the speech server (`asr.remote_backend`), here the one that started this
process.

    python -m auto_presenter.listener

Standard input carries messages: one byte of kind, four of length (big
endian), then the body.

    J  JSON. First `{"type": "start", "url", "token", "songs", "at"}`; later
       `{"type": "here", "item", "slide"}` when the person moves by hand.
    A  16 kHz mono int16 little-endian audio, contiguous.

Its end (the listener went away, or the speech server died) ends the process.
Standard output carries one JSON object a line:

    {"type": "listening"}                      ready for audio
    {"type": "track", "item", "word", "rate", "correction", "settle",
     "limit", "jump", "confidence"}            where to scroll, and how fast
    {"type": "at", "item", "slide"}            the slide being sung changed
    {"type": "words", "on"}                    words are being heard, or none
                                               have been for `QUIET_S`
    {"type": "key", "item", "shift"}           the key being played, 0-11
                                               semitones up from the song's
                                               chart; only when it's sure
                                               (`music.chart_key`)
    {"type": "failed"}                         it stopped; nothing more comes

A song may come with `chords`: how often its chart writes each chord, in the
chart's own key (24 counts: root * 2 from C, + 1 for a minor).

`word`, `item` and `slide` count the songs as they were sent. Logs go to
standard error, and never hold words or audio.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import queue
import struct
import sys
import threading
import time
from collections.abc import Callable, Iterator
from typing import Any, BinaryIO

import numpy as np

from auto_presenter.audio.types import SAMPLE_RATE, AudioFrame
from auto_presenter.error_reports import scrub
from auto_presenter.follower.openings import MIN_WORDS
from auto_presenter.music.chart_key import ChartKeyWatch

log = logging.getLogger(__name__)

HEADER = struct.Struct(">cI")
#: As often as the desktop's display brings the slide into step with the
#: moving track (`usePresentationSession.ts`).
SYNC_S = 0.25
#: No new words for this long: nobody's singing. It's three seconds without
#: any, and the second and a half a word usually takes to be heard: in steady
#: singing new ones can come four seconds apart (measured 2026-12-22).
QUIET_S = 4.5
#: The best any of a song's lines score while it isn't the one being sung (the
#: opening-line watch's gain). On two sets of four songs (2026-12-22) it was
#: over this in 99 of 103 passes while the song was sung, and in 2 of 11 once
#: the next had started.
UNHEARD_GAIN = 1.2
#: A score older than this says nothing about now.
UNHEARD_FOR_S = 6.0
#: Audio waiting for the engine: past this much it isn't keeping up, and the
#: oldest goes rather than the chart falling further behind.
MAX_QUEUED_S = 5.0


class PipeCapture:
    """The listener's audio as `AudioSession` reads a microphone. Its clock is
    the audio itself: what arrived, from zero."""

    def __init__(self) -> None:
        self._frames: queue.Queue[AudioFrame | None] = queue.Queue()
        self._samples = 0
        self._stopped = threading.Event()

    def start(self) -> None:
        self._stopped.clear()

    def stop(self) -> None:
        self._stopped.set()
        self._frames.put(None)

    def push(self, pcm: bytes) -> None:
        samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
        t0 = self._samples / SAMPLE_RATE
        self._samples += len(samples)
        self._frames.put(AudioFrame(samples=samples, t_start=t0, t_end=self._samples / SAMPLE_RATE))
        while self._queued_s() > MAX_QUEUED_S:
            try:
                self._frames.get_nowait()
            except queue.Empty:
                break

    def _queued_s(self) -> float:
        try:
            first = self._frames.queue[0]
        except IndexError:
            return 0.0
        return 0.0 if first is None else self._samples / SAMPLE_RATE - first.t_start

    def stream(self) -> Iterator[AudioFrame]:
        while not self._stopped.is_set():
            frame = self._frames.get()
            if frame is None:
                return
            yield frame


class Place:
    """The slide being sung, kept in step with the engine's moving track: what
    the desktop's operator window does in continuous mode
    (`usePresentationSession.syncSlideToTrack`), so the engine hears back
    where the screen is, as it does there."""

    def __init__(self, slides: list[list[list[str]]], at: tuple[int, int]) -> None:
        self._offsets = []
        for song in slides:
            offsets = [0]
            for words in song:
                offsets.append(offsets[-1] + len(words))
            self._offsets.append(offsets)
        self.at = at
        self._track: tuple[Any, float] | None = None

    def follow(self, msg: Any, now: float) -> bool:
        """A new track. False for a song that isn't there."""
        if not 0 <= msg["item_idx"] < len(self._offsets):
            return False
        self._track = (msg, now)
        return True

    def hops(self, msg: Any) -> bool:
        """Whether this track leads to another part of the song than the slide
        being sung or the next."""
        item, slide = self.at
        if msg["item_idx"] != item or not 0 <= item < len(self._offsets):
            return False
        o = self._offsets[item]
        # an instrumental between two verses isn't another part
        after = next((i for i in range(slide + 1, len(o) - 1) if o[i] < o[i + 1]), slide)
        to = self._slide_at(item, msg["word"] + msg["correction"])
        # a refrain of a word or two isn't listened for: "not heard" says nothing
        return to not in (slide, after) and o[to + 1] - o[to] >= MIN_WORDS

    def put(self, at: tuple[int, int]) -> None:
        """The person moved by hand: the old track no longer says where."""
        self._track = None
        self.at = at

    def step(self, now: float) -> bool:
        """Bring the slide up to `now`; True if it changed."""
        if self._track is None:
            return False
        msg, since = self._track
        item = msg["item_idx"]
        at = (item, self._slide_at(item, word_at(msg, now - since)))
        changed, self.at = at != self.at, at
        return changed

    def _slide_at(self, item: int, word: float) -> int:
        """`flow.ts` `slideAtWord`."""
        o = self._offsets[item]
        with_words = [i for i in range(len(o) - 1) if o[i] < o[i + 1]]
        for i in with_words:
            if word < o[i + 1]:
                return i
        return with_words[-1] if with_words else 0


def word_at(msg: Any, dt: float) -> float:
    """Where a `flow_position` track has got to after `dt` seconds."""
    dt = max(0.0, dt)
    settle = msg["settle_seconds"]
    moved = msg["rate_wps"] * dt + msg["correction"] * (
        min(1.0, dt / settle) if settle > 0 else 1.0
    )
    return min(msg["limit"], msg["word"] + moved)


class Client:
    """The engine's only client: it takes the broadcasts the desktop's windows
    would, and passes on the few a chart needs."""

    def __init__(
        self,
        place: Place,
        write: Callable[[dict], None],
        moved: Callable[[], None],
        keys: ChartKeyWatch | None = None,
        unheard: Callable[[int], bool] = lambda item: False,
        held: Callable[[], None] = lambda: None,
    ) -> None:
        self._place = place
        self._write = write
        self._moved = moved
        self.failed = asyncio.Event()
        #: Where the words heard have got to, in the audio, any since that
        #: aren't believed yet, and when there last was news.
        self._last_word = -1.0
        self._doubted: list[float] = []
        self._heard_at = 0.0
        self._words_on = False
        self._keys = keys
        self._unheard = unheard
        self._held = held
        self._key: tuple[int, int] | None = None

    async def send(self, data: str) -> None:
        msg = json.loads(data)
        kind = msg["kind"]
        if kind == "transcript_partial":
            self._hear([w["t_end"] for w in msg["words"]])
        elif kind == "flow_position":
            # Another song has started, and its words are being looked for in
            # this one: stay, rather than hop about until it's recognised.
            if self._place.hops(msg) and self._unheard(msg["item_idx"]):
                self._held()
                return
            if not self._place.follow(msg, time.monotonic()):
                return
            self._write(
                {
                    "type": "track",
                    "item": msg["item_idx"],
                    "word": round(msg["word"], 2),
                    "rate": round(msg["rate_wps"], 3),
                    "correction": round(msg["correction"], 2),
                    "settle": msg["settle_seconds"],
                    "limit": round(msg["limit"], 2),
                    "jump": msg["jump"],
                    "confidence": round(msg["confidence"], 3),
                }
            )
            self.sync()
        elif kind == "error" or (kind == "audio_session_state" and msg["state"] == "error"):
            log.error("the session failed: %s", msg.get("message") or msg.get("error"))
            self.failed.set()

    def _hear(self, ends: list[float]) -> None:
        """Two words that are news, close together, are singing. One alone is
        as often made of an empty room's noise; the same one comes again, a
        little moved, as it settles."""
        for end in sorted(ends):
            self._doubted = [d for d in self._doubted if end - d < QUIET_S]
            if end > self._last_word + 0.05 and all(abs(end - d) > 0.45 for d in self._doubted):
                self._doubted.append(end)
        if len(self._doubted) >= 2:
            self._last_word, self._doubted = max(self._doubted), []
            self._heard_at = time.monotonic()
            self._words(True)

    def _words(self, on: bool) -> None:
        if on != self._words_on:
            self._words_on = on
            self._write({"type": "words", "on": on})

    def sync(self) -> None:
        if time.monotonic() - self._heard_at >= QUIET_S:
            self._words(False)
        if self._place.step(time.monotonic()):
            self._moved()
        if self._keys is not None:
            item = self._place.at[0]
            if item != self._keys.item:  # another song: its key is heard afresh
                self._keys.item, self._keys.heard, self._key = item, None, None
            heard = self._keys.heard
            if heard is not None and heard != self._key and heard[0] == item:
                self._key = heard
                self._write({"type": "key", "item": item, "shift": heard[1]})


def unheard(item: int) -> bool:
    """Whether the last pass over every song's lines hardly heard this one."""
    from auto_presenter.server_state import _state

    watch, followers = _state.openings, _state.followers
    if watch is None or watch.last is None or followers is None:
        return False
    t, scored, best, _others = watch.last
    # not finite: the song has no line long enough to listen for
    return (
        scored == item
        and math.isfinite(best)
        and best < UNHEARD_GAIN
        and followers.audio_now - t < UNHEARD_FOR_S
    )


def forget_track() -> None:
    """A track was held back, so the page isn't where the engine thinks it is:
    the next one says where to be, not how to get there from a place the page
    never went."""
    from auto_presenter.server_state import _state

    if _state.flow_follower is not None:
        _state.flow_follower.track = None


def session_request(start: dict) -> Any:
    """The desktop's own "start" for these songs. Each song gets the blank
    slide the desktop puts first (nothing sung yet): what the engine was
    measured with."""
    from auto_presenter.protocol import (
        ParticleFilterTunables,
        SetlistContent,
        SetlistItemContent,
        StartAudioSessionRequest,
    )

    item, slide = start.get("at") or (0, None)
    return StartAudioSessionRequest(
        id=1,
        setlist_id="practice",
        setlist_content=SetlistContent(
            items=[
                SetlistItemContent(
                    item_idx=i,
                    song_id=str(s.get("id", i)),
                    title=str(s.get("title", "")),
                    slides=[[], *s["slides"]],
                    slide_sections=["other:0", *s["sections"]] if s.get("sections") else [],
                )
                for i, s in enumerate(start["songs"])
            ]
        ),
        ai_mode="active",
        start_item_idx=item,
        start_slide_idx=0 if slide is None else slide + 1,
        spoken_instructions=False,
        # One hearing of the next song's line opens it. A service with no band
        # playing asks for two, since a sermon quotes lyrics; nobody preaches
        # here, and a wrong page costs little.
        tunables=ParticleFilterTunables(openings_confirm_without_band=False),
    )


def _read(stdin: BinaryIO, deliver: Callable[[bytes, bytes], None]) -> None:
    """Messages from standard input until it ends, on a thread of its own."""
    try:
        while len(head := stdin.read(HEADER.size)) == HEADER.size:
            kind, n = HEADER.unpack(head)
            body = stdin.read(n)
            if len(body) < n:
                break
            deliver(kind, body)
    finally:
        deliver(b"", b"")


async def run(stdin: BinaryIO, write: Callable[[dict], None], speech: Any = None) -> None:
    """`speech`: the engine that listens (a test's), else the speech server
    the start message names."""
    from auto_presenter import server
    from auto_presenter.protocol import RecordSlideChangeNotification
    from auto_presenter.server_state import _state

    loop = asyncio.get_running_loop()
    inbox: asyncio.Queue[tuple[bytes, bytes]] = asyncio.Queue()
    capture = PipeCapture()

    def deliver(kind: bytes, body: bytes) -> None:
        if kind == b"A":
            capture.push(body)
        else:
            loop.call_soon_threadsafe(inbox.put_nowait, (kind, body))

    threading.Thread(target=_read, args=(stdin, deliver), daemon=True, name="stdin").start()

    kind, body = await inbox.get()
    if kind != b"J":
        return
    start = json.loads(body)
    request = session_request(start)
    slides = [list(i.slides) for i in request.setlist_content.items]
    place = Place(slides, (request.start_item_idx, request.start_slide_idx))

    def moved(source: str = "ai") -> None:
        item, slide = place.at
        server._handle_slide_change(
            RecordSlideChangeNotification(item_idx=item, slide_idx=slide, source=source)
        )
        if source == "ai":
            write({"type": "at", "item": item, "slide": max(0, slide - 1)})

    keys = ChartKeyWatch([s.get("chords") for s in start["songs"]], place.at[0])
    _state.chart_key = keys

    client = Client(place, write, moved, keys, unheard, forget_track)
    _state.clients.add(client)  # type: ignore[arg-type]
    if speech is None:
        from auto_presenter.asr.remote_backend import RemoteStreamingBackend

        token = start["token"]
        speech = RemoteStreamingBackend(start["url"], lambda: token)
    await server._start_audio_session(
        client,  # type: ignore[arg-type]
        request,
        capture=capture,
        speech=speech,
        ack=False,
    )
    if _state.audio_session is None or client.failed.is_set():
        write({"type": "failed"})
        return
    moved("manual")
    write({"type": "listening"})

    async def ticks() -> None:
        while True:
            await asyncio.sleep(SYNC_S)
            client.sync()
            if getattr(speech, "refused_token", None):
                # the server stopped it (no longer a member, the allowance
                # used up): say so rather than sit there deaf
                client.failed.set()

    async def messages() -> None:
        while True:
            kind, body = await inbox.get()
            if kind != b"J":
                return
            m = json.loads(body)
            if m.get("type") == "here":
                item = int(m["item"])
                if 0 <= item < len(slides):
                    place.put((item, min(int(m["slide"]) + 1, len(slides[item]) - 1)))
                    moved("override")

    tasks = [asyncio.create_task(c) for c in (ticks(), messages(), client.failed.wait())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        if client.failed.is_set():
            write({"type": "failed"})
    finally:
        for t in tasks:
            t.cancel()
        await server._stop_audio_session()


class NoWords(logging.Formatter):
    """The engine's log lines without the words sung or said («…»). On the
    church's own computer they stay in its log; here the log is the server's."""

    def format(self, record: logging.LogRecord) -> str:
        return scrub(super().format(record))


def main() -> None:
    log_to = logging.StreamHandler(sys.stderr)
    log_to.setFormatter(NoWords("%(levelname)s %(name)s: %(message)s"))
    logging.basicConfig(level=logging.INFO, handlers=[log_to])
    # A listener has no library, keys or saved settings, and must never pick
    # up this computer's (a Mac running the speech server for development).
    from auto_presenter.api_keys import HOSTED_AI_FILE_ENV, KEYS_FILE_ENV

    os.environ[KEYS_FILE_ENV] = os.devnull
    os.environ.pop(HOSTED_AI_FILE_ENV, None)
    # Only messages on standard output: anything a library prints goes to the log.
    out = os.fdopen(os.dup(1), "w", buffering=1, encoding="utf-8")
    os.dup2(2, 1)
    lock = threading.Lock()

    def write(m: dict) -> None:
        with lock:
            out.write(json.dumps(m, separators=(",", ":")) + "\n")
            out.flush()

    try:
        asyncio.run(run(sys.stdin.buffer, write))
    except BrokenPipeError:
        pass  # the speech server went away
    finally:
        # threads still waiting on a socket mustn't keep the process
        os._exit(0)


if __name__ == "__main__":
    main()
