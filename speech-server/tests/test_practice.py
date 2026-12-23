"""`/practice` with a stand-in for the engine process: who gets in, what may
be sent, and what's passed on."""

import json
import struct
import os
import sys
import time
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import practice
import tokens

SECRET = "test-secret"
SONGS = [{"title": "Amazing Grace", "slides": [["amazing", "grace"], ["how", "sweet"]], "sections": ["verse:1", "verse:1"]}]

#: Says what it was sent, and what it was given to work with.
ENGINE = r"""
import json, os, struct, sys
def out(m): print(json.dumps(m), flush=True)
def read():
    h = sys.stdin.buffer.read(5)
    if len(h) < 5: return None, None
    k, n = struct.unpack(">cI", h)
    return k, sys.stdin.buffer.read(n)
k, b = read()
start = json.loads(b)
out({"type": "started", "start": start, "env": sorted(os.environ)})
MODE
while True:
    k, b = read()
    if k is None: break
    if k == b"J": out(json.loads(b))
    else: out({"type": "audio", "bytes": len(b)})
"""


def client(mode='out({"type": "listening"})', **kw):
    api = FastAPI()
    code = ENGINE.replace("MODE", mode)
    practice.add_practice(api, secret=SECRET, stream_url="ws://here", command=lambda: [sys.executable, "-c", code], **kw)
    return TestClient(api)


def auth(kind="practice", secret=SECRET):
    return {"X-Speech-Token": tokens.mint(secret, 60, "org_1", "user_1", kind=kind)}


def start(**kw):
    return json.dumps({"type": "start", "songs": SONGS, **kw})


def running(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def closed(ws) -> int:
    with pytest.raises(WebSocketDisconnect) as e:
        while True:
            ws.receive_text()
    return e.value.code


@pytest.mark.parametrize("headers", [{}, auth(kind=None), auth(secret="other")])
def test_only_a_practice_token_gets_in(headers):
    with pytest.raises(WebSocketDisconnect) as e:
        with client().websocket_connect("/practice", headers=headers) as ws:
            ws.receive_text()
    assert e.value.code == 4401


class Reporter:
    def __init__(self, refuse=False, answer=True):
        self.refuse, self.answer, self.got = refuse, answer, []

    def refused(self, org, user, kind):
        assert (org, user, kind) == ("org_1", "user_1", "practice")
        return self.refuse

    def report(self, totals):
        self.got.append(totals)
        return self.answer


def test_the_time_held_is_counted_with_no_sound_at_all(monkeypatch):
    monkeypatch.setattr(practice, "REPORT_EVERY_S", 0.05)
    rep = Reporter()
    with client(reporter=rep).websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        ws.receive_json()
        time.sleep(0.3)
    until = time.monotonic() + 5
    while not (rep.got and rep.got[-1]["final"]) and time.monotonic() < until:
        time.sleep(0.02)
    assert len(rep.got) > 2 and len({r["stream"] for r in rep.got}) == 1
    last = rep.got[-1]
    assert last["final"] and last["kind"] == "practice" and last["user"] == "user_1"
    assert last["wall_seconds"] >= 0.3 and last["audio_seconds"] == 0


def test_a_stop_from_the_server_closes_it(monkeypatch):
    monkeypatch.setattr(practice, "REPORT_EVERY_S", 0.05)
    with client(reporter=Reporter(answer=False)).websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        assert closed(ws) == 4402


def test_someone_refused_is_told():
    with pytest.raises(WebSocketDisconnect) as e:
        with client(reporter=Reporter(refuse=True)).websocket_connect("/practice", headers=auth()) as ws:
            ws.receive_text()
    assert e.value.code == 4402


def test_sound_and_places_go_to_the_engine_and_its_answers_come_back(monkeypatch):
    monkeypatch.setenv("SPEECH_TOKEN_SECRET", SECRET)
    monkeypatch.setenv("MODAL_THING", "x")
    with client().websocket_connect("/practice", headers=auth()) as ws:
        chords = [0] * 23 + [30_000]
        ws.send_text(start(at=[0, 9], songs=[{**SONGS[0], "chords": chords}, *SONGS[1:]]))
        first = ws.receive_json()
        assert first["start"]["songs"][0]["chords"] == chords
        assert first["start"]["songs"][0]["slides"] == SONGS[0]["slides"]
        assert first["start"]["at"] == [0, 1]  # held to the song
        assert first["start"]["url"] == "ws://here"
        claims = tokens.verify(SECRET, first["start"]["token"])
        assert (claims["org"], claims["user"], claims["kind"]) == ("org_1", "user_1", "practice")
        assert not {"SPEECH_TOKEN_SECRET", "MODAL_THING"} & set(first["env"])
        assert ws.receive_json() == {"type": "listening"}
        ws.send_bytes(bytes(3200))
        assert ws.receive_json() == {"type": "audio", "bytes": 3200}
        ws.send_text(json.dumps({"type": "here", "item": 0, "slide": 1}))
        assert ws.receive_json() == {"type": "here", "item": 0, "slide": 1}
        ws.send_text(json.dumps({"type": "end"}))
        assert closed(ws) == 1000


@pytest.mark.parametrize(
    "first",
    [
        "not json",
        "[" * 100_000,
        json.dumps({"type": "start", "songs": []}),
        json.dumps({"type": "start", "songs": SONGS * 61}),
        json.dumps({"type": "start", "songs": [{"slides": [["x" * 61]]}]}),
        json.dumps({"type": "start", "songs": [{"slides": [["x"]] * 201}]}),
        json.dumps({"type": "start", "songs": [{"slides": [["x"]], "sections": ["a", "b"]}]}),
        json.dumps({"type": "start", "songs": [{"slides": [["x"]], "chords": [1] * 23}]}),
        json.dumps({"type": "start", "songs": [{"slides": [["x"]], "chords": [-1] * 24}]}),
        json.dumps({"type": "start", "songs": [{"slides": [["x"]], "chords": [True] * 24}]}),
        json.dumps({"type": "start", "songs": SONGS, "at": [3, 0]}),
        json.dumps({"type": "start", "songs": SONGS, "at": [float("inf"), 0]}),
    ],
)
def test_a_bad_start_never_reaches_an_engine(first):
    with client("raise SystemExit").websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(first)
        assert closed(ws) == 1008


@pytest.mark.parametrize("sound", [b"123", bytes(32002)])
def test_what_isnt_sound_closes_it(sound):
    with client().websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        ws.send_bytes(sound)
        assert closed(ws) == 1008


def test_sound_faster_than_it_can_be_played_closes_it():
    with client().websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        for _ in range(14):
            ws.send_bytes(bytes(32000))
        assert closed(ws) == 1008


@pytest.mark.parametrize("mode", ['out({"type": "failed"})', "sys.exit(1)", 'out({"type": "listening"}); sys.exit(1)'])
def test_an_engine_that_stops_is_an_error_to_retry(mode):
    with client(mode).websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        assert closed(ws) == 1011


@pytest.mark.parametrize("mode, counted", [("sys.exit(1)", False), ('out({"type": "listening"})', True)])
def test_one_that_never_started_isnt_counted(mode, counted):
    rep = Reporter()
    with client(mode, reporter=rep).websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        ws.receive_json()
        if counted:
            ws.receive_json()
            ws.send_text(json.dumps({"type": "end"}))
        assert closed(ws) == (1000 if counted else 1011)
    time.sleep(0.2)
    assert bool(rep.got) == counted


def test_silence_ends_it(monkeypatch):
    monkeypatch.setattr(practice, "IDLE_S", 0.2)
    with client().websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        assert closed(ws) == practice.IDLE_CODE


def tone(level: float) -> bytes:
    return struct.pack("<1600h", *[int(level * 32767) * (1 if i % 2 else -1) for i in range(1600)])


@pytest.mark.parametrize("level, ends", [(0.0005, True), (0.02, False)])
def test_a_quiet_room_ends_it_and_quiet_singing_doesnt(monkeypatch, level, ends):
    monkeypatch.setattr(practice, "QUIET_S", 0.2)
    with client().websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        ws.receive_json()
        for _ in range(8):
            ws.send_bytes(tone(level))
            time.sleep(0.05)
        if not ends:
            ws.send_text(json.dumps({"type": "end"}))
        assert closed(ws) == (practice.IDLE_CODE if ends else 1000)


@pytest.mark.parametrize("flood", [b"", json.dumps({"type": "here", "item": 0, "slide": 0})])
def test_a_flood_of_messages_closes_it(monkeypatch, flood):
    monkeypatch.setattr(practice, "MESSAGES_AHEAD", 50)
    with client().websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        ws.receive_json()
        for _ in range(200):
            ws.send_bytes(flood) if isinstance(flood, bytes) else ws.send_text(flood)
        assert closed(ws) == 1008


def test_messages_without_sound_dont_keep_it_open(monkeypatch):
    monkeypatch.setattr(practice, "IDLE_S", 0.3)
    with client().websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        ws.receive_json()
        ws.receive_json()
        for _ in range(8):
            ws.send_bytes(b"")
            ws.send_text(json.dumps({"type": "here", "item": 0, "slide": 0}))
            time.sleep(0.05)
        assert closed(ws) == practice.IDLE_CODE


def test_leaving_while_it_starts_ends_the_engine(monkeypatch):
    left = []
    real = practice.asyncio.create_subprocess_exec

    async def spawn(*a, **k):
        left.append(await real(*a, **k))
        return left[-1]

    monkeypatch.setattr(practice.asyncio, "create_subprocess_exec", spawn)
    with client("import time; time.sleep(30)").websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        ws.receive_json()
        ws.close()  # hung up; the server is still running
        until = time.monotonic() + 5
        while running(left[0].pid) and time.monotonic() < until:
            time.sleep(0.05)
        assert not running(left[0].pid)


def test_a_song_opened_while_it_starts_is_heard():
    with client('import time; time.sleep(0.3); out({"type": "listening"})').websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        ws.send_text(json.dumps({"type": "here", "item": 0, "slide": 1}))
        ws.receive_json()
        assert ws.receive_json() == {"type": "listening"}
        assert ws.receive_json() == {"type": "here", "item": 0, "slide": 1}


def test_one_left_on_ends_for_good(monkeypatch):
    monkeypatch.setattr(practice, "LONGEST_S", 0.0)
    with client().websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        assert closed(ws) == 4408


def test_the_engine_goes_when_the_listener_does():
    began = time.monotonic()
    with client().websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        ws.receive_json()
        ws.receive_json()
    assert time.monotonic() - began < 6


def test_engines_reach_the_same_app_through_a_port_of_their_own():
    """On Modal nothing listens on the computer itself, so `/practice` opens a
    port, once, for the engine processes beside it."""
    import asyncio

    import websockets
    from fastapi import WebSocket

    api = FastAPI()
    loops = []

    @api.websocket("/stream")
    async def stream(ws: WebSocket):
        await ws.accept()
        loops.append(asyncio.get_running_loop())
        await ws.send_text(ws.url.path)
        await ws.close()

    async def go():
        beside = practice.Beside(api)
        first, second = await asyncio.gather(beside(), beside())
        assert first == second and first.startswith("ws://127.0.0.1:")
        assert await beside() == first  # a later listener too
        async with websockets.connect(first + "/stream") as ws:
            assert await ws.recv() == "/stream"
        assert loops == [asyncio.get_running_loop()]
        beside.server.should_exit = True
        await beside.running
        await asyncio.sleep(0.05)  # its sockets close

    asyncio.run(go())
