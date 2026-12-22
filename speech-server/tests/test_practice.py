"""`/practice` with a stand-in for the engine process: who gets in, what may
be sent, and what's passed on."""

import json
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


def test_a_refused_organization_is_told():
    with pytest.raises(WebSocketDisconnect) as e:
        with client(refused=lambda org: org == "org_1").websocket_connect("/practice", headers=auth()) as ws:
            ws.receive_text()
    assert e.value.code == 4402


def test_sound_and_places_go_to_the_engine_and_its_answers_come_back(monkeypatch):
    monkeypatch.setenv("SPEECH_TOKEN_SECRET", SECRET)
    monkeypatch.setenv("MODAL_THING", "x")
    with client().websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start(at=[0, 9]))
        first = ws.receive_json()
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
        json.dumps({"type": "start", "songs": []}),
        json.dumps({"type": "start", "songs": SONGS * 61}),
        json.dumps({"type": "start", "songs": [{"slides": [["x" * 61]]}]}),
        json.dumps({"type": "start", "songs": [{"slides": [["x"]] * 201}]}),
        json.dumps({"type": "start", "songs": [{"slides": [["x"]], "sections": ["a", "b"]}]}),
        json.dumps({"type": "start", "songs": SONGS, "at": [3, 0]}),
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


def test_silence_ends_it(monkeypatch):
    monkeypatch.setattr(practice, "IDLE_S", 0.2)
    with client().websocket_connect("/practice", headers=auth()) as ws:
        ws.send_text(start())
        assert closed(ws) == 1000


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
        async with websockets.connect(first + "/stream") as ws:
            assert await ws.recv() == "/stream"
        assert loops == [asyncio.get_running_loop()]
        beside.server.should_exit = True
        await beside.running
        await asyncio.sleep(0.05)  # its sockets close

    asyncio.run(go())
