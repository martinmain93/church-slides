"""One practice listener (`auto_presenter.listener`): the audio pipe, the
place it keeps, and the messages it gives, without a speech server."""

import asyncio
import io
import json

import numpy as np
import pytest

from auto_presenter import listener
from auto_presenter.asr.backend import MockASRBackend
from auto_presenter.asr.types import TranscriptEvent, Word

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


def test_it_follows_words_and_ends_with_its_input():
    said = [w for s in SONG["slides"] for w in s]
    schedule = []
    for n in range(3, len(said) + 1, 3):
        words = [
            Word(text=w, t_start=0.4 * i, t_end=0.4 * i + 0.3, confidence=0.95)
            for i, w in enumerate(said[:n])
        ]
        schedule.append((0.4 * n, TranscriptEvent(words=words, is_final=False, segment_id=0)))
    start = {"type": "start", "songs": [SONG], "at": None}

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


def test_the_log_never_holds_the_words():
    import logging

    from auto_presenter.error_reports import said

    record = logging.LogRecord(
        "auto_presenter.x", logging.INFO, "f.py", 1, "song change: heard «%s» (gain %.1f)", (said("amazing grace"), 6.7), None
    )
    line = listener.NoWords("%(message)s").format(record)
    assert "amazing" not in line
    assert "gain 6.7" in line
