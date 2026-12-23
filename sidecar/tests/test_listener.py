"""One practice listener (`auto_presenter.listener`): the audio pipe, the
place it keeps, and the messages it gives, without a speech server."""

import asyncio
import io
import json
from types import SimpleNamespace

import numpy as np
import pytest

from auto_presenter import listener
from auto_presenter.asr.backend import MockASRBackend
from auto_presenter.asr.types import TranscriptEvent, Word
from auto_presenter.server_state import _state

SONG = {
    "title": "Amazing Grace",
    "slides": [
        "amazing grace how sweet the sound".split(),
        "that saved a wretch like me".split(),
        "i once was lost but now am found".split(),
    ],
    "sections": ["verse:1", "verse:1", "verse:1"],
}
TRACK = {
    "item_idx": 0,
    "word": 0.0,
    "rate_wps": 2.0,
    "correction": 1.0,
    "settle_seconds": 2.0,
    "limit": 8.0,
}


def pcm(seconds: float) -> bytes:
    return np.zeros(int(16000 * seconds), "<i2").tobytes()


def framed(kind: bytes, body: bytes) -> bytes:
    return listener.HEADER.pack(kind, len(body)) + body


def test_the_track_is_read_as_the_display_reads_it():
    assert listener.word_at(TRACK, 0) == 0
    assert listener.word_at(TRACK, 1) == 2.5  # half the correction in
    assert listener.word_at(TRACK, 2) == 5
    assert listener.word_at(TRACK, 60) == 8  # waits at the limit


def test_the_place_moves_with_the_track_and_a_hand_ends_it():
    place = listener.Place([[[], *SONG["slides"]]], (0, 0))
    place.follow(TRACK, now=10.0)
    assert place.step(10.0) and place.at == (0, 1)  # past the blank
    assert not place.step(11.0)
    assert place.step(20.0) and place.at == (0, 2)
    place.put((0, 3))
    assert not place.step(30.0) and place.at == (0, 3)
    assert not place.follow({**TRACK, "item_idx": 5}, now=30.0)


def test_audio_past_what_the_engine_keeps_up_with_goes_oldest_first():
    pipe = listener.PipeCapture()
    for _ in range(80):
        pipe.push(pcm(0.1))
    pipe._frames.put(None)
    frames = list(pipe.stream())
    assert frames[-1].t_end == pytest.approx(8.0)
    assert frames[0].t_start == pytest.approx(3.0, abs=0.2)


def test_a_session_starts_like_the_desktops_with_a_blank_first():
    request = listener.session_request({"songs": [SONG], "at": [0, 1]})
    item = request.setlist_content.items[0]
    assert item.slides[0] == [] and len(item.slides) == len(item.slide_sections) == 4
    assert request.start_slide_idx == 2
    assert listener.session_request({"songs": [SONG], "at": None}).start_slide_idx == 0
    assert request.spoken_instructions is False


def test_it_follows_words_and_ends_with_its_input(monkeypatch):
    said = [w for s in SONG["slides"] for w in s]
    schedule = []
    for n in range(3, len(said) + 1, 3):
        words = [
            Word(text=w, t_start=0.4 * i, t_end=0.4 * i + 0.3, confidence=0.95)
            for i, w in enumerate(said[:n])
        ]
        schedule.append((0.4 * n, TranscriptEvent(words=words, is_final=False, segment_id=0)))
    start = {"type": "start", "songs": [{**SONG, "chords": [3] * 24}], "at": None}
    made: list[listener.Client] = []

    class Seen(listener.Client):
        def __init__(self, *a) -> None:
            super().__init__(*a)
            made.append(self)

    monkeypatch.setattr(listener, "Client", Seen)
    monkeypatch.setattr(_state, "chart_key", None)
    monkeypatch.setattr(_state, "tunables", _state.tunables)  # practice's own aren't the next test's

    class Paced(io.BytesIO):
        """Sound at three times its pace, so it takes seconds, not ten."""

        def read(self, n=-1):
            if n > 1000:
                import time

                time.sleep(0.1 / 3)
            return super().read(n)

    stdin = Paced(framed(b"J", json.dumps(start).encode()) + framed(b"A", pcm(0.1)) * 90)
    got: list[dict] = []
    asyncio.run(asyncio.wait_for(listener.run(stdin, got.append, MockASRBackend(schedule)), 30))

    # Its sound didn't wait to be asked for, as an app's does.
    assert [m for m in got if m["type"] != "words"][0] == {"type": "listening"}
    assert {"type": "words", "on": True} in got
    tracks = [m for m in got if m["type"] == "track"]
    assert tracks and {t["item"] for t in tracks} == {0}
    assert all(0 <= t["word"] <= len(said) for t in tracks)
    # slides as they were sent: the leading blank isn't one
    assert {m["slide"] for m in got if m["type"] == "at"} <= {0, 1, 2}
    assert not [m for m in got if m["type"] == "failed"]
    # the session hears the key against the chart it was sent, and knows when to stay put
    assert _state.chart_key is made[0]._keys and _state.chart_key._charts[0] is not None
    assert made[0]._unheard is listener.unheard


def test_it_says_when_words_are_heard_and_when_they_stop(monkeypatch):
    now = [100.0]
    monkeypatch.setattr(listener.time, "monotonic", lambda: now[0])
    got: list[dict] = []
    client = listener.Client(listener.Place([[[], *SONG["slides"]]], (0, 0)), got.append, lambda: None)

    def hear(*ends: float) -> None:
        words = [{"text": "x", "t_start": e - 0.2, "t_end": e} for e in ends]
        asyncio.run(client.send(json.dumps({"kind": "transcript_partial", "words": words, "is_final": False})))

    client.sync()
    assert got == []  # nothing heard yet
    hear(1.0, 1.5)
    now[0] += 4  # as far apart as they come in steady singing
    client.sync()
    hear(4.4, 5.0)
    assert got == [{"type": "words", "on": True}]
    now[0] += 3
    hear(5.0)  # the same word again, settled
    now[0] += 2
    client.sync()
    client.sync()
    assert got[1:] == [{"type": "words", "on": False}]
    hear(12.0)
    hear(12.2)
    hear(19.0)
    assert not got[2:]  # one at a time: an empty room's noise
    hear(19.0, 19.6)
    assert got[2:] == [{"type": "words", "on": True}]


def test_it_stays_put_in_a_song_that_isnt_being_heard():
    got: list[dict] = []
    place = listener.Place([[[], *SONG["slides"]]], (0, 1))
    lost = [True]
    client = listener.Client(place, got.append, lambda: None, unheard=lambda item: lost[0])

    def track(word: float) -> None:
        msg = {
            **TRACK,
            "kind": "flow_position",
            "word": word,
            "correction": 0.0,
            "rate_wps": 0.0,
            "limit": 19.0,
            "jump": True,
            "confidence": 0.5,
        }
        asyncio.run(client.send(json.dumps(msg)))

    track(14.0)  # two slides on
    assert place.at == (0, 1) and not got
    track(7.0)  # the next slide: that's going on, not hopping
    assert place.at == (0, 2) and len(got) == 1
    lost[0] = False
    track(1.0)  # back to the start, and singing it
    assert place.at == (0, 1) and len(got) == 2


def test_after_staying_put_it_doesnt_come_back_from_where_it_never_went(monkeypatch):
    """The engine's own track had gone to another part; the page hadn't."""
    from auto_presenter.decision.flow import FlowFollower

    words = [[f"w{s}{i}" for i in range(8)] for s in range(6)]
    item = SimpleNamespace(slides=[SimpleNamespace(words=w) for w in words], spoken=False)
    follower = FlowFollower(setlist=SimpleNamespace(item=lambda i: item))
    monkeypatch.setattr(_state, "flow_follower", follower)
    clock = [100.0]
    monkeypatch.setattr(listener.time, "monotonic", lambda: clock[0])
    place, got, seen = listener.Place([words], (0, 1)), [], []
    client = listener.Client(
        place, got.append, lambda: seen.append(place.at[1]), unheard=lambda i: True, held=listener.forget_track
    )

    def engine_at(slide: int) -> None:
        t = clock[0]
        track = follower.update({(0, slide, 2, 0): 1.0}, t_observed=t, t_now=t, rate_wps=0.5)
        if track is not None:
            msg = {
                "kind": "flow_position", "item_idx": 0, "word": track.word0, "rate_wps": track.rate_wps,
                "correction": track.correction, "settle_seconds": track.settle_seconds, "limit": track.limit,
                "jump": track.jump, "confidence": track.confidence,
            }  # fmt: skip
            asyncio.run(client.send(json.dumps(msg)))

    for slide in (1, 4, 4, 1, 1):
        engine_at(slide)
        for _ in range(4):
            clock[0] += 0.5
            client.sync()
    assert seen == [] and place.at == (0, 1)
    assert len(got) >= 2  # it did go on being told where to be


def test_going_on_past_an_instrumental_isnt_hopping():
    place = listener.Place([[[], ["one", "two"], [], ["three", "four"], ["alleluia"], "la la la la".split()]], (0, 1))
    track = lambda word: {**TRACK, "word": word, "correction": 0.0}  # noqa: E731
    assert not place.hops(track(0.5))
    assert not place.hops(track(2.5))
    assert not place.hops(track(4.5))  # too short to be listened for
    assert place.hops(track(5.5))


def test_a_song_is_unheard_only_on_fresh_evidence(monkeypatch):
    def last(*seen) -> None:
        monkeypatch.setattr(_state, "openings", SimpleNamespace(last=seen or None))

    monkeypatch.setattr(_state, "followers", SimpleNamespace(audio_now=20.0))
    last()
    assert not listener.unheard(0)
    last(18.0, 0, 0.4, [])
    assert listener.unheard(0) and not listener.unheard(1)
    last(18.0, 0, 2.0, [])
    assert not listener.unheard(0)
    last(10.0, 0, 0.4, [])  # too long ago
    assert not listener.unheard(0)
    last(18.0, 0, float("-inf"), [])  # no line long enough to listen for
    assert not listener.unheard(0)


def test_practice_opens_the_next_song_on_one_hearing():
    request = listener.session_request({"songs": [SONG]})
    assert request.tunables.openings_confirm_without_band is False


def test_the_key_is_said_once_for_the_song_open():
    got: list[dict] = []
    keys = listener.ChartKeyWatch([None, None])
    place = listener.Place([[[], *SONG["slides"]]] * 2, (0, 1))
    client = listener.Client(place, got.append, lambda: None, keys)
    client.sync()
    assert got == []
    keys.heard = (0, 5)
    client.sync()
    client.sync()
    assert got == [{"type": "key", "item": 0, "shift": 5}]
    place.put((1, 0))
    client.sync()
    assert keys.item == 1 and keys.heard is None
    place.put((0, 1))
    client.sync()
    assert len(got) == 1  # not said again from what was heard before
    keys.heard = (0, 5)
    client.sync()
    assert len(got) == 2


def test_the_log_never_holds_the_words():
    import logging

    from auto_presenter.error_reports import said

    record = logging.LogRecord(
        "auto_presenter.x", logging.INFO, "f.py", 1, "song change: heard «%s» (gain %.1f)", (said("amazing grace"), 6.7), None
    )
    line = listener.NoWords("%(message)s").format(record)
    assert "amazing" not in line
    assert "gain 6.7" in line
