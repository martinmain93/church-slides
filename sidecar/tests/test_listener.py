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


#: A chorus of two slides, sung after each verse; one more part, and it again.
CHORUS = ["joy to the world the lord is come".split(), "let earth receive her king".split()]
HYMN = [
    [],
    "no more let sins and sorrows grow".split(),
    *CHORUS,
    "he rules the world with truth and grace".split(),
    *CHORUS,
    "and wonders of his love".split(),
]


def engine_at(slide: int, item: int = 0) -> dict:
    o = listener._offsets(HYMN)
    return {
        "item_idx": item, "word": o[slide] + 1.0, "rate_wps": 1.0, "correction": 0.0,
        "settle_seconds": 2.0, "limit": float(o[slide + 1]), "jump": True, "confidence": 0.9,
    }  # fmt: skip


def slides_of(page: listener.Page, engine: list[int], step: float = 0.5) -> list[int]:
    """Where the page is, as the engine goes through these slides."""
    seen = []
    for i, slide in enumerate(engine):
        page.follow(engine_at(slide), 100.0 + i * step)
        seen.append(page.at[1])
    return seen


def test_the_page_stays_with_the_chorus_its_on():
    page = listener.Page([HYMN], (0, 0))
    # the engine takes the first time through for the second, and comes back
    assert slides_of(page, [1, 2, 5, 6, 2, 3]) == [1, 2, 2, 3, 3, 3]
    # after another verse it's the second one, whichever the engine says
    page = listener.Page([HYMN], (0, 4))
    page.follow({**engine_at(4), "word": listener._offsets(HYMN)[5] - 1.0}, 99.0)
    assert slides_of(page, [2, 3, 7]) == [5, 6, 7]


@pytest.mark.parametrize("stays", [1, 8, 20])
def test_a_verse_just_begun_isnt_leapt_over_to_the_next_copy(stays):
    """The engine reads back to the chorus just left: the one after the verse
    has the same words, but it isn't being sung yet."""
    page = listener.Page([HYMN], (0, 3))
    assert slides_of(page, [3, 4]) == [3, 4]
    seen = slides_of(page, [2] * stays + [4])
    assert set(seen) <= {4, 2} and seen[-1] in (4, 2)
    assert seen[: min(stays, 8)] == [4] * min(stays, 8)
    if stays < 9:
        assert seen[-1] == 4


def test_a_chorus_really_sung_again_is_the_one_before_the_verse():
    """However far the verse would have got meanwhile."""
    page = listener.Page([HYMN], (0, 3))
    page.follow(engine_at(3), 98.0)
    page.follow({**engine_at(4), "rate_wps": 2.0}, 99.0)
    heard, seen = "joy to the world the lord is come".split(), []
    for i in range(12):
        t = 100.0 + i / 2
        page.hear([(t - 2, heard[i % len(heard)])], t)
        page.follow(engine_at(2), t)
        seen.append(page.at[1])
    assert seen[0] == 4 and seen[-1] == 2 and set(seen) == {4, 2}


def test_a_verse_sung_twice_isnt_leapt_over_either():
    """Both choruses then follow the same words, so that says nothing."""
    page = listener.Page([[[], HYMN[1], HYMN[4], HYMN[1], HYMN[4]]], (0, 2))
    song = page._songs[0]
    o = listener._offsets(song)

    def at(slide: int, t: float) -> int:
        page.follow({**engine_at(1), "word": o[slide] + 1.0, "limit": float(o[slide + 1])}, t)
        return page.at[1]

    assert [at(2, 100.0), at(3, 101.0)] == [2, 3]
    assert [at(2, 102.0 + i / 2) for i in range(4)] == [3] * 4
    assert at(3, 104.0) == 3


def test_a_chorus_three_times_over_is_left_near_its_end():
    """Though the engine is on the last of them from the start."""
    song = [[], HYMN[1], HYMN[4], HYMN[4], HYMN[4]]
    o = listener._offsets(song)
    page = listener.Page([song], (0, 1))
    seen = []
    for i in range(12):  # eight words, two a second
        track = {**engine_at(1), "word": o[4] + i / 2 + 0.5, "limit": float(o[5]), "rate_wps": 2.0}
        page.follow({**track, "word": min(track["word"], o[5] - 0.5)}, 100.0 + i / 4)
        seen.append(page.at[1])
    assert seen[:10] == [2] * 10 and seen[-1] > 2


def test_words_shared_with_a_wrong_part_dont_take_the_page_in_a_silence():
    song = [
        [],
        "all my days i will sing of the glory of your name".split(),
        HYMN[1],
        "i will rise when the morning comes".split(),
    ]
    o = listener._offsets(song)
    page = listener.Page([song], (0, 1))
    page.follow({**engine_at(1), "limit": float(o[2])}, 100.0)
    page.follow({**engine_at(1), "word": o[3] + 1.0, "limit": float(o[4])}, 102.0)
    page.hear([(101.5 + i / 2, w) for i, w in enumerate(song[1][3:])], 103.0)
    for i in range(160):
        page.again(103.0 + i / 4, heard=i < 16)
    assert page.at == (0, 1)


def test_a_short_tag_sung_before_a_silence_is_gone_to():
    """Its words are all on the page already, so only staying there says so."""
    song = [[], "praise him praise him all the day".split(), HYMN[1], HYMN[4], "praise him".split()]
    o = listener._offsets(song)

    def ends(words: list[str]) -> int:
        page = listener.Page([song], (0, 1))
        page.follow({**engine_at(1), "limit": float(o[2])}, 100.0)
        tag = {**engine_at(1), "word": o[4] + 0.5, "limit": float(o[5]), "rate_wps": 0.0}
        assert page.follow(tag, 101.0) is None
        page.hear([(100.5 + i / 2, w) for i, w in enumerate(words)], 102.5)
        for i in range(20):
            page.again(102.5 + i / 4, heard=i < 4)
        return page.at[1]

    assert ends(["praise", "him"]) == 4
    assert ends(["praise"]) == 1  # one word isn't enough
    assert ends([]) == 1


def test_a_chorus_sung_twice_over_isnt_left_early():
    song = [[], HYMN[1], CHORUS[0], CHORUS[0], HYMN[4], CHORUS[0]]
    o = listener._offsets(song)

    def at(slide: int, word: float) -> dict:
        return {**engine_at(1), "word": o[slide] + word, "limit": float(o[slide + 1]), "rate_wps": 0.0}

    page = listener.Page([song], (0, 1))
    page.follow(at(1, 1.0), 100.0)
    page.follow(at(2, 1.0), 101.0)
    page.follow(at(5, 2.0), 102.0)
    assert page.at == (0, 2)
    page.follow(at(5, len(CHORUS[0]) - 1.0), 103.0)  # it's done: the next one
    page.follow(at(5, 1.0), 106.0)
    assert page.at == (0, 3)


def test_a_copys_place_is_the_same_word_of_the_one_shown():
    page = listener.Page([HYMN], (0, 0))
    o = listener._offsets(HYMN)
    page.follow(engine_at(1), 100.0)
    page.follow(engine_at(2), 101.0)
    track = page.follow({**engine_at(5), "word": o[5] + 3.0}, 102.0)
    assert not track["jump"]
    assert track["word"] + track["correction"] == pytest.approx(o[2] + 3.0)
    assert track["limit"] == o[3]


def test_a_guess_elsewhere_that_doesnt_last_doesnt_move_the_page():
    page = listener.Page([HYMN], (0, 0))
    assert slides_of(page, [1, 1, 7, 7, 7, 1, 1, 7, 7, 1]) == [1] * 10
    # nor does stepping on too soon and back bring it back for a moment
    page = listener.Page([HYMN], (0, 0))
    assert slides_of(page, [1, 2, 1, 1, 2]) == [1, 2, 2, 2, 2]
    # the words of the part just left don't bring it back, new ones do
    page = listener.Page([HYMN], (0, 0))
    page.follow(engine_at(1), 100.0)
    page.follow(engine_at(2), 101.0)
    page.hear([(10.0, "sins"), (10.4, "and"), (10.8, "sorrows")], 101.5)
    assert page.follow(engine_at(1), 101.6) is None
    page.hear([(14.0, "sins"), (14.4, "and")], 104.0)
    assert page.follow(engine_at(1), 104.1) and page.at == (0, 1)


@pytest.mark.parametrize("begun", [0, 4])
def test_the_first_guess_isnt_believed_anywhere_either(begun):
    page = listener.Page([HYMN], (0, begun))
    assert slides_of(page, [7, 7, begun or 1]) == [begun, begun, begun or 1]


def test_a_move_not_believed_is_asked_about_again():
    """The engine sends one track, is sure of it, and says no more."""
    page = listener.Page([HYMN], (0, 0))
    page.follow(engine_at(1), 100.0)
    assert page.follow({**engine_at(7), "rate_wps": 0.0}, 101.0) is None
    assert page.again(104.5) is None
    assert page.again(105.1)["jump"] and page.at == (0, 7)
    assert page.again(105.2) is None
    # its words are heard after it said so
    page = listener.Page([HYMN], (0, 0))
    page.follow(engine_at(1), 100.0)
    page.follow(engine_at(7), 101.0)
    page.hear([(10.0, "wonders")], 101.5)
    assert page.again(101.5) and page.at == (0, 7)
    # moved by hand: what the engine said before is over
    page.follow(engine_at(1), 102.0)
    page.put((0, 4))
    assert page.again(110.0) is None


@pytest.mark.parametrize("begun, to", [(1, 4), (4, 1), (7, 4)])
def test_a_move_sent_as_a_correction_waits_as_long(begun, to):
    """Short moves come from the words alone (decision/flow.py) as the old
    place, and how far off it is: not a jump."""
    o = listener._offsets(HYMN)
    page = listener.Page([HYMN], (0, begun))
    page.follow(engine_at(begun), 100.0)
    off = {
        **engine_at(to), "word": o[begun] + 1.0, "correction": float(o[to] - o[begun]),
        "rate_wps": 0.0, "limit": float(o[max(begun, to) + 1]), "jump": False,
    }  # fmt: skip
    assert page.follow(off, 101.0) is None
    for t in range(1, 16):
        assert page.again(101.0 + t / 4) is None and page.at == (0, begun)
    assert page.again(105.1)["jump"] and page.at == (0, to)


def test_a_move_not_believed_is_dropped_while_another_song_is_looked_for(monkeypatch):
    now, lost = [100.0], [False]
    monkeypatch.setattr(listener.time, "monotonic", lambda: now[0])
    page = listener.Page([HYMN], (0, 1))
    client = listener.Client(
        listener.Place([HYMN], (0, 1)), lambda m: None, lambda: None, unheard=lambda i: lost[0], page=page
    )

    def track(slide: int) -> None:
        asyncio.run(client.send(json.dumps({"kind": "flow_position", **engine_at(slide)})))

    track(1)
    track(7)
    lost[0] = True
    now[0] += 1
    track(4)  # held
    for _ in range(20):
        now[0] += 0.5
        client.sync()
    assert page.at == (0, 1)


def test_staying_somewhere_doesnt_count_against_the_words_heard():
    page = listener.Page([HYMN], (0, 1))
    page.follow(engine_at(1), 100.0)
    page.follow({**engine_at(7), "rate_wps": 0.0}, 101.0)
    for t in (102.0, 104.0, 106.0):
        words = "abide with me fast falls".split()
        page.hear([(t - 2 + i / 5, w) for i, w in enumerate(words)], t)
        page.again(t)
        assert page.at == (0, 1)
    # nobody sings: it stays
    for t in range(107, 130):
        assert page.again(float(t), heard=False) is None
    # they do again, and the engine is still there
    page.hear([(130.0, "la")], 130.0)
    assert page.again(130.0) is None
    assert page.again(134.0) and page.at == (0, 7)


def test_nothing_moves_or_lights_in_a_pause(monkeypatch):
    now = [100.0]
    monkeypatch.setattr(listener.time, "monotonic", lambda: now[0])
    got: list[dict] = []
    page = listener.Page([HYMN], (0, 1))
    client = listener.Client(listener.Place([HYMN], (0, 1)), got.append, lambda: None, page=page)

    def send(**msg) -> None:
        asyncio.run(client.send(json.dumps(msg)))

    sung = "no more let sins".split()
    words = [{"text": w, "t_start": i / 2, "t_end": i / 2 + 0.4} for i, w in enumerate(sung)]
    send(kind="transcript_partial", words=words)
    send(kind="flow_position", **engine_at(1))
    now[0] += 3
    send(kind="flow_position", **{**engine_at(7), "rate_wps": 0.0})  # a wrong guess, then silence
    got.clear()
    for _ in range(120):
        now[0] += 0.25
        client.sync()
    assert got == [{"type": "words", "on": False}] and page.at == (0, 1)


def test_words_settled_and_said_again_arent_new():
    """A final transcript, then what's left of the partial."""
    page = listener.Page([HYMN], (0, 0))
    page.follow(engine_at(1), 99.0)
    heard = [(10.0, "more"), (10.4, "let"), (10.8, "sins"), (11.2, "and")]
    page.hear(heard, 100.0)
    page.follow(engine_at(2), 100.5)
    page.hear(heard[:1], 102.6)
    page.hear([(t + 0.1, w) for t, w in heard[1:]], 102.6)
    assert page.follow(engine_at(1), 102.7) is None and page.at == (0, 2)


def test_an_instrumental_or_a_word_alone_is_passed_over():
    song = [[], HYMN[1], ["amen"], HYMN[4], [], HYMN[7], CHORUS[0], CHORUS[1]]
    o = listener._offsets(song)

    def go(page, slides, step=0.5):
        for i, s in enumerate(slides):
            msg = {**engine_at(1), "word": o[s] + 1.0, "limit": float(o[s + 1]), "rate_wps": 0.0}
            page.follow(msg, 100.0 + i * step)
        return page.at[1]

    assert go(listener.Page([song], (0, 0)), [1, 3]) == 3  # past "amen"
    # going on over the instrumental is staying there: 4 s in all
    page = listener.Page([song], (0, 7))
    assert go(page, [7] + [3] * 5 + [5] * 5) == 5


def test_the_page_goes_where_the_engine_stays():
    page = listener.Page([HYMN], (0, 0))
    seen = slides_of(page, [1] + [7] * 10)
    assert seen[:9] == [1] * 9 and seen[9:] == [7, 7]
    page = listener.Page([HYMN], (0, 0))
    assert slides_of(page, [1, 2] + [1] * 9)[-1] == 1  # one back too


def test_the_page_goes_at_once_where_the_words_are_sung():
    page = listener.Page([HYMN], (0, 0))
    page.follow(engine_at(1), 100.0)
    page.hear([(10.0, "And"), (10.4, "wonders,")], 100.2)
    track = page.follow(engine_at(7), 100.5)
    assert page.at == (0, 7) and track["jump"]
    # one word that's only there will do, while it's new
    page = listener.Page([HYMN], (0, 0))
    page.follow(engine_at(1), 100.0)
    page.hear([(10.0, "wonders")], 100.2)
    assert page.follow(engine_at(7), 100.5)
    page = listener.Page([HYMN], (0, 0))
    page.follow(engine_at(1), 100.0)
    page.hear([(10.0, "wonders")], 100.2)
    assert page.follow(engine_at(7), 160.0) is None  # a minute ago
    page = listener.Page([HYMN], (0, 0))
    page.follow(engine_at(1), 100.0)
    page.hear([(10.0, "wonders"), (14.0, "oh")], 100.2)
    assert page.follow(engine_at(7), 100.5) is None
    # words the page has too say nothing about the other part
    page = listener.Page([HYMN], (0, 3))
    page.follow(engine_at(3), 100.0)
    page.hear([(10.0, "the"), (10.4, "world")], 100.2)
    assert page.follow(engine_at(1), 100.5) is None


def test_words_heard_again_differently_take_the_first_ones_place():
    page = listener.Page([HYMN], (0, 0))
    page.hear([(1.0, "and"), (1.5, "wonder")], 1.0)
    page.hear([(1.5, "wonders"), (2.0, "of")], 2.0)
    assert [w for _, w, _ in page._words] == ["and", "wonders", "of"]
    page.hear([(30.0, "his")], 30.0)
    assert [w for _, w, _ in page._words] == ["his"]


def test_begun_part_way_the_page_waits_for_singing():
    page = listener.Page([HYMN], (0, 4))
    assert page.follow(engine_at(4), 100.0, singing=False) is None
    assert page.follow(engine_at(5), 101.0, singing=False) is None
    assert page.at == (0, 4)
    assert page.follow(engine_at(4), 102.0, singing=True)["jump"]


def test_another_song_opens_where_the_engine_is():
    page = listener.Page([HYMN, HYMN], (0, 0))
    page.follow(engine_at(4), 100.0)
    assert page.follow(engine_at(1, item=1), 100.5)["jump"]
    assert page.at == (1, 1)


def test_the_bar_comes_on_as_the_page_gets_to_a_part(monkeypatch):
    now = [100.0]
    monkeypatch.setattr(listener.time, "monotonic", lambda: now[0])
    got: list[dict] = []
    page = listener.Page([HYMN], (0, 0))
    client = listener.Client(listener.Place([HYMN], (0, 0)), got.append, lambda: None, page=page)

    def track(slide: int) -> None:
        asyncio.run(client.send(json.dumps({"kind": "flow_position", **engine_at(slide)})))

    def sing(t: float) -> None:
        words = [{"text": "la", "t_start": t + i, "t_end": t + i + 0.4} for i in range(2)]
        asyncio.run(client.send(json.dumps({"kind": "transcript_partial", "words": words})))

    sing(0.0)
    now[0] += 5
    client.sync()
    assert [m["on"] for m in got if m["type"] == "words"] == [True, False]
    got.clear()
    track(1)
    assert [m["type"] for m in got] == ["words", "track", "at"]
    now[0] += 6
    client.sync()
    assert got[-1] == {"type": "words", "on": False}  # nobody sang it
    now[0] += 12
    track(1)
    assert got[-1]["type"] == "track"  # still there: nothing new to mark
    # an instrumental: the page's place changes, and nothing is lit
    track(2)
    assert [m["type"] for m in got[-2:]] == ["track", "at"] and not client._words_on
    sing(20.0)
    assert client._words_on
    got.clear()
    track(7)  # not believed yet, and nothing said
    assert got == []
    now[0] += 4.1
    client.sync()
    assert got[-1] == {"type": "at", "item": 0, "slide": 6}


def test_the_song_begins_on_the_blank_before_it():
    assert listener.session_request({"songs": [SONG], "at": [0, 0]}).start_slide_idx == 0
    assert listener.session_request({"songs": [SONG], "at": [0, 2]}).start_slide_idx == 3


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
