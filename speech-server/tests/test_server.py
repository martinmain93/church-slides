"""The speech server's websocket with a fake engine: tokens, words, phones,
and the failed-step watchdog.

    cd sidecar && uv run --no-sync --with fastapi --with httpx \
        python -m pytest ../speech-server/tests -q
"""

import base64
import json
import time
import logging
import sys
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server
import tokens

from auto_presenter.asr.types import TranscriptEvent, Word
from auto_presenter.follower import next_line

SECRET = "test-secret"


class FakeBackend:
    """One final word per audio frame, at that frame's time."""

    def streamer(self, pass_timer=None):
        return self

    def transcribe(self, frames):
        for i, f in enumerate(frames):
            yield TranscriptEvent(
                words=[Word(text="holy", t_start=f.t_start, t_end=f.t_end, confidence=0.9)],
                is_final=True,
                segment_id=i,
            )


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def reported(got, n=1, within=3.0):
    """The final report goes from its own thread: wait for it."""
    end = time.monotonic() + within
    while len(got.got) < n and time.monotonic() < end:
        time.sleep(0.02)
    return got.got


def words_only(ws, n):
    """The next `n` messages that aren't "alive"."""
    out = []
    while len(out) < n:
        m = json.loads(ws.receive_text())
        if m["type"] != "alive":
            out.append(m)
    return out


def client(**kw):
    api = server.make_api(FakeBackend(), secret=SECRET, gpu="fake", load_s=1.0, build="abc", **kw)
    return TestClient(api)


def pcm(seconds=0.1):
    return np.zeros(int(16000 * seconds), "<i2").tobytes()


def test_tokens_round_trip_and_refuse():
    t = tokens.mint(SECRET, 60, "org_1")
    assert tokens.verify(SECRET, t)["org"] == "org_1"
    assert tokens.verify("other", t) is None
    assert tokens.verify(SECRET, tokens.mint(SECRET, -1)) is None
    assert tokens.verify(SECRET, "nonsense") is None
    payload, sig = t.split(".")
    assert tokens.verify(SECRET, payload + "x." + sig) is None


def test_health_reports_the_build():
    r = client().get("/health").json()
    assert r == {"ok": True, "load_s": 1.0, "gpu": "fake", "build": "abc"}


@pytest.mark.parametrize(
    "token", ["", "bad.token", tokens.mint("other", 60), tokens.mint(SECRET, -5)]
)
def test_a_bad_token_is_closed(token):
    with pytest.raises(WebSocketDisconnect) as e:
        with client().websocket_connect("/stream", headers=auth(token)) as ws:
            ws.receive_text()
    assert e.value.code == 4401  # closed before accepting: a real client sees HTTP 403


def test_words_come_back_at_the_room_clock():
    with client().websocket_connect("/stream", headers=auth(tokens.mint(SECRET, 60))) as ws:
        assert json.loads(ws.receive_text())["type"] == "ready"
        ws.send_text(json.dumps({"type": "start", "t0": 5.0}))
        for _ in range(3):
            ws.send_bytes(pcm())
        msgs = words_only(ws, 3)
        ws.send_text(json.dumps({"type": "end"}))
    assert [m["type"] for m in msgs] == ["words"] * 3
    assert msgs[0]["words"][0][1] == pytest.approx(5.0)
    assert msgs[2]["words"][0][2] == pytest.approx(5.3)


def test_phones_only_when_asked():
    head = lambda feats: np.ones((3, 4), np.float32)  # noqa: E731
    encode = lambda samples: np.zeros(8, np.float32)  # noqa: E731
    c = client(phone_head=head, encode=encode)
    n = int(next_line.WINDOW_S / 0.1) + 6
    for asked in (True, False):
        with c.websocket_connect("/stream", headers=auth(tokens.mint(SECRET, 60))) as ws:
            ws.receive_text()
            ws.send_text(json.dumps({"type": "start", "t0": 0.0, "phones": asked}))
            for _ in range(n):
                ws.send_bytes(pcm())
            seen = words_only(ws, n)
            ws.send_text(json.dumps({"type": "end"}))
            while True:  # the rest, until the server closes
                try:
                    seen.append(json.loads(ws.receive_text()))
                except WebSocketDisconnect:
                    break
        phones = [m for m in seen if m["type"] == "phones"]
        if asked:
            assert phones, "no phones"
            got = np.frombuffer(base64.b64decode(phones[0]["logits"]), "<f2").reshape(
                phones[0]["shape"]
            )
            assert np.array_equal(got, np.ones((3, 4)))
        else:
            assert not phones


def test_watchdog_exits_after_failures_in_a_row():
    exits = []
    w = server.StepWatch(exit=exits.append)
    lg = logging.getLogger("test.watch")
    lg.addHandler(w)
    for _ in range(server.FAILED_STEPS_TO_EXIT - 1):
        lg.warning("qwen step failed: boom")
    w.ok()  # a step with words in between
    for _ in range(server.FAILED_STEPS_TO_EXIT - 1):
        lg.warning("qwen step failed: boom")
    assert exits == []
    lg.warning("qwen step failed: boom")
    assert exits == [3]


class Reports:
    """A stand-in for the Church Slides server's usage endpoint."""

    def __init__(self, answer=True):
        self.answer = answer
        self.got: list[dict] = []

    def __call__(self, body: bytes):
        self.got.append(json.loads(body))
        return self.answer


def test_usage_is_reported_when_a_stream_closes():
    got = Reports()
    rep = server.UsageReporter(SECRET, None, post=got)
    c = client(reporter=rep, report_every_s=3600)
    with c.websocket_connect("/stream", headers=auth(tokens.mint(SECRET, 60, 'org_1'))) as ws:
        ws.receive_text()
        ws.send_text(json.dumps({"type": "start", "t0": 0.0}))
        for _ in range(5):
            ws.send_bytes(pcm())
        words_only(ws, 5)
        ws.send_text(json.dumps({"type": "end"}))
    assert len(reported(got)) == 1
    final = got.got[0]
    assert final["org"] == "org_1" and final["final"] is True
    assert final["audio_seconds"] == pytest.approx(0.5)
    assert final["gpu"] == "fake" and final["build"] == "abc"


def test_a_stop_closes_the_stream_and_refuses_the_org_for_a_while():
    got = Reports(answer=False)
    rep = server.UsageReporter(SECRET, None, post=got)
    c = client(reporter=rep, report_every_s=0.05)
    token = tokens.mint(SECRET, 60, "org_2")
    with pytest.raises(WebSocketDisconnect) as e:
        with c.websocket_connect("/stream", headers=auth(token)) as ws:
            ws.receive_text()
            ws.send_text(json.dumps({"type": "start", "t0": 0.0}))
            while True:
                ws.send_bytes(pcm())
                ws.receive_text()
                time.sleep(0.01)
    assert e.value.code == 4402
    assert rep.refused("org_2", None) and not rep.refused("org_3", None)
    assert not rep.refused("org_2", "someone else")
    with pytest.raises(WebSocketDisconnect) as e:
        with c.websocket_connect("/stream", headers=auth(token)) as ws:
            ws.receive_text()
    assert e.value.code == 4402


def test_practice_that_ran_out_never_stops_a_service():
    rep = server.UsageReporter(SECRET, None, post=lambda body: False)
    rep.report({"org": "org_5", "kind": "practice"})
    assert rep.refused("org_5", None, "practice") and not rep.refused("org_5", None)
    with client(reporter=rep).websocket_connect("/stream", headers=auth(tokens.mint(SECRET, 60, "org_5"))) as ws:
        ws.receive_text()  # it's let in
    rep.report({"org": "org_6"})
    assert rep.refused("org_6", None) and not rep.refused("org_6", None, "practice")


def test_an_unreachable_server_doesnt_stop_the_stream():
    rep = server.UsageReporter(SECRET, None, post=lambda body: None)
    c = client(reporter=rep, report_every_s=0.01)
    with c.websocket_connect("/stream", headers=auth(tokens.mint(SECRET, 60, 'org_4'))) as ws:
        ws.receive_text()
        ws.send_text(json.dumps({"type": "start", "t0": 0.0}))
        for _ in range(20):
            ws.send_bytes(pcm())
            assert words_only(ws, 1)[0]["type"] == "words"
        ws.send_text(json.dumps({"type": "end"}))
    assert not rep.refused("org_4", None)


def test_reports_are_signed_as_the_server_checks():
    sent = {}

    class Resp:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            pass

        def read(self):
            return b'{"continue": true}'

    def fake_urlopen(req, timeout):
        sent["sig"] = req.headers["X-speech-signature"]
        sent["ua"] = req.headers["User-agent"]
        sent["body"] = req.data
        return Resp()

    import urllib.request

    real = urllib.request.urlopen
    urllib.request.urlopen = fake_urlopen
    try:
        ok = server.UsageReporter(SECRET, "https://api.test/internal/speech/usage").report(
            {"stream": "s", "org": "o"}
        )
    finally:
        urllib.request.urlopen = real
    assert ok is True
    assert sent["sig"] == tokens.sign(SECRET, sent["body"].decode())
    assert not sent["ua"].startswith("Python-urllib")  # Cloudflare refuses it


def test_a_wake_up_with_no_audio_isnt_reported():
    got = Reports()
    c = client(reporter=server.UsageReporter(SECRET, None, post=got), report_every_s=3600)
    with c.websocket_connect("/stream", headers=auth(tokens.mint(SECRET, 60, 'org_5'))) as ws:
        ws.receive_text()
    assert got.got == []


# --- what a client can't do to the counting, or to the other streams -------


def closes_with(c, token, send):
    """Run `send(ws)` after "ready"; the close code the server ends with."""
    with pytest.raises(WebSocketDisconnect) as e:
        with c.websocket_connect("/stream", headers=auth(token)) as ws:
            ws.receive_text()
            send(ws)
            while True:
                ws.receive_text()
    return e.value.code


def test_the_token_in_the_url_is_not_accepted():
    with pytest.raises(WebSocketDisconnect) as e:
        with client().websocket_connect(f"/stream?token={tokens.mint(SECRET, 60)}") as ws:
            ws.receive_text()
    assert e.value.code == 4401


@pytest.mark.parametrize("t0", [float("nan"), float("inf"), "nan", "x", -1.0])
def test_a_bad_clock_closes_the_stream_and_audio_is_still_counted(t0):
    got = Reports()
    c = client(reporter=server.UsageReporter(SECRET, None, post=got), report_every_s=3600)

    def send(ws):
        ws.send_text(json.dumps({"type": "start", "t0": 0.0}))
        for _ in range(5):
            ws.send_bytes(pcm())
        ws.send_text(json.dumps({"type": "start", "t0": t0}))  # a second start, or a bad one

    assert closes_with(c, tokens.mint(SECRET, 60, "org_6"), send) == 1008
    assert reported(got)[-1]["final"] and got.got[-1]["audio_seconds"] == pytest.approx(0.5)


def test_malformed_audio_closes_the_stream_but_it_is_counted():
    got = Reports()
    c = client(reporter=server.UsageReporter(SECRET, None, post=got), report_every_s=3600)

    def send(ws):
        ws.send_text(json.dumps({"type": "start", "t0": 0.0}))
        for _ in range(5):
            ws.send_bytes(pcm())
        ws.send_bytes(b"\x01")  # odd length

    assert closes_with(c, tokens.mint(SECRET, 60, "org_7"), send) == 1008
    assert reported(got)[-1]["audio_seconds"] == pytest.approx(0.5)


def test_audio_faster_than_real_time_is_closed(monkeypatch):
    monkeypatch.setattr(server, "AHEAD_S", 1.0)

    def send(ws):
        ws.send_text(json.dumps({"type": "start", "t0": 0.0}))
        for _ in range(40):  # 4 s at once
            ws.send_bytes(pcm())

    assert closes_with(client(), tokens.mint(SECRET, 60), send) == 1008


def test_a_stream_that_never_starts_is_closed(monkeypatch):
    monkeypatch.setattr(server, "START_WITHIN_S", 0.2)
    assert closes_with(client(), tokens.mint(SECRET, 60), lambda ws: None) == 1008


def test_a_stream_with_no_audio_is_closed(monkeypatch):
    monkeypatch.setattr(server, "IDLE_S", 0.3)
    send = lambda ws: ws.send_text(json.dumps({"type": "start", "t0": 0.0}))  # noqa: E731
    assert closes_with(client(), tokens.mint(SECRET, 60), send) == 1000


def test_the_server_says_alive_with_what_it_has_received():
    with client().websocket_connect("/stream", headers=auth(tokens.mint(SECRET, 60))) as ws:
        ws.receive_text()
        ws.send_text(json.dumps({"type": "start", "t0": 2.0}))
        ws.send_bytes(pcm(0.5))
        alive = None
        while alive is None:
            m = json.loads(ws.receive_text())
            alive = m if m["type"] == "alive" else None
        ws.send_text(json.dumps({"type": "end"}))
    assert alive["t"] == pytest.approx(2.5)


def test_an_engine_that_dies_closes_the_socket():
    class Dies(FakeBackend):
        def transcribe(self, frames):
            next(iter(frames))
            raise RuntimeError("boom")

    api = server.make_api(Dies(), secret=SECRET, gpu="fake", load_s=1.0)

    def send(ws):
        ws.send_text(json.dumps({"type": "start", "t0": 0.0}))
        ws.send_bytes(pcm())

    assert closes_with(TestClient(api), tokens.mint(SECRET, 60), send) == 1011


@pytest.mark.parametrize("code,expect", [(400, False), (401, False), (403, None), (429, None), (503, None)])
def test_a_refused_report_stops_and_a_failed_one_doesnt(code, expect):
    import io
    import urllib.error
    import urllib.request

    def fake_urlopen(req, timeout):
        raise urllib.error.HTTPError(req.full_url, code, "x", {}, io.BytesIO(b""))

    real = urllib.request.urlopen
    urllib.request.urlopen = fake_urlopen
    try:
        got = server.UsageReporter(SECRET, "https://api.test/u").report({"stream": "s", "org": "o"})
    finally:
        urllib.request.urlopen = real
    assert got is expect


class FakeScorer:
    """Scores a span by its length; remembers the audio it was given."""

    def __init__(self):
        self.audio = []

    def score(self, audio, spans, place_among=None):
        from auto_presenter.follower.scorer import ScoreResult

        self.audio.append(np.asarray(audio))
        scores = np.asarray([float(len(s)) for s in spans], np.float32)
        best = int(np.argmax(scores[: place_among or len(spans)]))
        return ScoreResult(scores, best, 1.25)


def scores_reply(ws):
    while True:
        m = json.loads(ws.receive_text())
        if m["type"] == "scores":
            return m


def test_ready_says_whether_it_scores():
    for scorer, want in ((FakeScorer(), True), (None, False)):
        with client(scorer=scorer).websocket_connect(
            "/stream", headers=auth(tokens.mint(SECRET, 60))
        ) as ws:
            assert json.loads(ws.receive_text())["scores"] is want


def test_spans_are_scored_against_the_streams_own_audio():
    scorer = FakeScorer()
    with client(scorer=scorer).websocket_connect(
        "/stream", headers=auth(tokens.mint(SECRET, 60))
    ) as ws:
        ws.receive_text()
        ws.send_text(json.dumps({"type": "start", "t0": 10.0}))
        for k in range(90):  # 9 s, each 0.1 s frame its own level
            ws.send_bytes(np.full(1600, k, "<i2").tobytes())
        ws.send_text(json.dumps(
            {"type": "score", "id": 1, "t_end": 19.0, "add": ["come thou fount", "of every"],
             "spans": [1, 0], "place_among": 1}
        ))
        first = scores_reply(ws)
        # spans sent once are referred to by index after
        ws.send_text(json.dumps(
            {"type": "score", "id": 2, "t_end": 17.0, "add": ["blessing"], "spans": [2, 0]}
        ))
        second = scores_reply(ws)
        ws.send_text(json.dumps({"type": "end"}))
    assert first["id"] == 1 and first["scores"] == [8.0, 15.0]
    assert first["best"] == 0, "placed among the first span only"
    assert first["place_s"] == 1.25 and first["t_end"] == 19.0
    assert second["scores"] == [8.0, 15.0]
    level = lambda x: round(float(x) * 32768)  # noqa: E731
    assert len(scorer.audio[0]) == 6 * 16000, "the trailing 6 s window"
    assert (level(scorer.audio[0][0]), level(scorer.audio[0][-1])) == (30, 89)
    assert len(scorer.audio[1]) == 6 * 16000
    assert (level(scorer.audio[1][0]), level(scorer.audio[1][-1])) == (10, 69), "ends at t_end"


def test_audio_sent_with_a_request_is_scored():
    scorer = FakeScorer()
    audio = base64.b64encode(np.zeros(16000 * 6, "<i2").tobytes()).decode()
    with client(scorer=scorer).websocket_connect(
        "/stream", headers=auth(tokens.mint(SECRET, 60))
    ) as ws:
        ws.receive_text()
        ws.send_text(json.dumps({"type": "start", "t0": 0.0}))
        ws.send_text(
            json.dumps({"type": "score", "id": 3, "add": ["a"], "spans": [0], "audio": audio})
        )
        got = scores_reply(ws)
        ws.send_text(json.dumps({"type": "end"}))
    assert got["scores"] == [1.0] and got["t_end"] is None
    assert len(scorer.audio[0]) == 6 * 16000


def test_scoring_without_a_scorer_or_audio_is_refused_not_fatal():
    with client().websocket_connect("/stream", headers=auth(tokens.mint(SECRET, 60))) as ws:
        ws.receive_text()
        ws.send_text(json.dumps({"type": "start", "t0": 0.0}))
        ws.send_text(
            json.dumps({"type": "score", "id": 1, "t_end": 1.0, "add": ["a"], "spans": [0]})
        )
        assert scores_reply(ws)["error"] == "no scorer"
    with client(scorer=FakeScorer()).websocket_connect(
        "/stream", headers=auth(tokens.mint(SECRET, 60))
    ) as ws:
        ws.receive_text()
        ws.send_text(json.dumps({"type": "start", "t0": 0.0}))
        ws.send_text(
            json.dumps({"type": "score", "id": 1, "t_end": 1.0, "add": ["a"], "spans": [0]})
        )
        assert scores_reply(ws)["error"] == "no audio"


@pytest.mark.parametrize(
    "req",
    [
        {"add": ["x" * 201], "spans": [0]},
        {"add": ["a"], "spans": [5]},
        {"add": ["a"] * 4001, "spans": [0]},
        {"add": ["a"], "spans": []},
        {"add": ["a"], "spans": [0], "audio": "not base64!"},
    ],
)
def test_a_bad_score_request_closes_the_stream(req):
    with client(scorer=FakeScorer()).websocket_connect(
        "/stream", headers=auth(tokens.mint(SECRET, 60))
    ) as ws:
        ws.receive_text()
        ws.send_text(json.dumps({"type": "start", "t0": 0.0}))
        ws.send_text(json.dumps({"type": "score", "id": 1, "t_end": 1.0, **req}))
        with pytest.raises(WebSocketDisconnect) as e:
            while True:
                ws.receive_text()
    assert e.value.code == 1008


def test_scoring_beyond_its_share_of_the_gpu_is_refused(monkeypatch):
    monkeypatch.setattr(server, "SCORE_SHARE", 0.0)
    monkeypatch.setattr(server, "SCORE_ALLOWANCE_S", 0.0)
    with client(scorer=FakeScorer()).websocket_connect(
        "/stream", headers=auth(tokens.mint(SECRET, 60))
    ) as ws:
        ws.receive_text()
        ws.send_text(json.dumps({"type": "start", "t0": 0.0}))
        for _ in range(20):
            ws.send_bytes(pcm())
        req = {"type": "score", "t_end": 2.0, "add": [], "spans": [0]}
        ws.send_text(json.dumps({**req, "id": 1, "add": ["a"]}))
        assert "scores" in scores_reply(ws)
        ws.send_text(json.dumps({**req, "id": 2}))
        assert scores_reply(ws)["error"] == "busy"
