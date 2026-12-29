"""Recordings of our own practices: who is recorded, what's kept, and that
none of it can end a practice."""

import json
import re
import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from starlette.websockets import WebSocketDisconnect

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]

import recorder
import tokens
from recorder import Recordings
from test_practice import SECRET, SONGS, client, closed, start

TOLD = {"type": "recorded"}


def headers(rec: object = True):
    """A token with any `rec` at all: `mint` only makes the true one."""
    claims = {"exp": time.time() + 60, "org": "org_1", "user": "user_1", "kind": "practice"}
    if rec is not None:
        claims["rec"] = rec
    payload = tokens._b64(json.dumps(claims).encode())
    return {"X-Speech-Token": f"{payload}.{tokens.sign(SECRET, payload)}"}


def finished(root):
    """The one recording, once it's all written."""
    until = time.monotonic() + 5
    while time.monotonic() < until:
        for meta in root.glob("*/meta.json"):
            if '"code"' in meta.read_text():
                return meta.parent
        time.sleep(0.02)
    raise AssertionError("no finished recording")


def practise(c, h, *messages, **first):
    """Everything the app got, for a practice that sends these."""
    got = []
    with c.websocket_connect("/practice", headers=h) as ws:
        ws.send_text(start(**{"at": [0, 1], "shows_recorded": True, **first}))
        while not got or got[-1]["type"] != "listening":
            got.append(ws.receive_json())
        for m in messages:
            if isinstance(m, str):
                ws.send_text(m)
                continue
            ws.send_bytes(m)
            got.append(ws.receive_json())
            while got[-1]["type"] != "audio":
                got.append(ws.receive_json())
        ws.send_text(json.dumps({"type": "end"}))
        with pytest.raises(WebSocketDisconnect) as e:
            while True:
                got.append(ws.receive_json())
        assert e.value.code == 1000
    return got


#: An engine that takes a moment to start, and writes a trace where it's told to.
SLOW = """
import time; time.sleep(0.3)
trace = os.environ.get("AUTO_PRESENTER_FOLLOWER_TRACE")
if trace and os.path.isdir(os.path.dirname(trace)): open(trace, "a").write("{}\\n")
out({"type": "listening"})
"""


@pytest.mark.parametrize("rec", [None, False, "true", 1, [True]])
def test_nobody_is_recorded_without_the_claim(tmp_path, rec):
    log = json.dumps({"type": "log", "events": [{"type": "hand"}]}, separators=(",", ":"))
    got = practise(client(SLOW, recordings=Recordings(tmp_path)), headers(rec), bytes(3200), log)
    assert TOLD not in got
    assert "AUTO_PRESENTER_FOLLOWER_TRACE" not in got[0]["env"]
    assert list(tmp_path.iterdir()) == []


@pytest.mark.parametrize("shows", [None, False, "true", 1])
def test_nor_in_an_app_that_couldnt_say_so(tmp_path, shows):
    """One from before there were recordings sends no such field."""
    first = {"type": "start", "songs": SONGS} | ({} if shows is None else {"shows_recorded": shows})
    with client(SLOW, recordings=Recordings(tmp_path)).websocket_connect("/practice", headers=headers()) as ws:
        ws.send_text(json.dumps(first))
        got = [ws.receive_json(), ws.receive_json()]
        ws.send_bytes(bytes(3200))
        got.append(ws.receive_json())  # nothing before the sound's own answer
        ws.send_text(json.dumps({"type": "end"}))
        assert closed(ws) == 1000
    assert [m["type"] for m in got] == ["started", "listening", "audio"]
    assert "AUTO_PRESENTER_FOLLOWER_TRACE" not in got[0]["env"]
    assert list(tmp_path.iterdir()) == []


def test_nor_without_a_folder():
    assert TOLD not in practise(client(SLOW), headers())


def test_the_minted_claim_is_the_one_that_records():
    assert tokens.verify(SECRET, tokens.mint(SECRET, 60, kind="practice", rec=True))["rec"] is True
    assert "rec" not in tokens.verify(SECRET, tokens.mint(SECRET, 60, kind="practice"))


def test_what_is_kept(tmp_path):
    commits = []
    into = Recordings(tmp_path, commit=lambda: commits.append(1), build="b1")
    sound = bytes(range(200)) * 16
    log = [{"type": "client", "version": "1.2.3", "at": 1}, {"type": "scroll", "y": "x" * 3000, "at": 2}]
    got = practise(
        client(SLOW, recordings=into),
        headers(),
        sound,
        json.dumps({"type": "log", "events": log}, separators=(",", ":")),
        json.dumps({"type": "here", "item": 0, "slide": 0}),
        sound,
    )
    assert [m["type"] for m in got[:3]] == ["started", "recorded", "listening"]
    d = finished(tmp_path)
    assert re.fullmatch(r"\d{8}T\d{6}Z-[0-9a-f]{8}", d.name)
    meta = json.loads((d / "meta.json").read_text())
    assert (meta["org"], meta["user"], meta["build"], meta["code"]) == ("org_1", "user_1", "b1", 1000)
    assert meta["audio_seconds"] == 0.2 and meta["client"]["version"] == "1.2.3"
    assert "shows_recorded" not in got[0]["start"]
    first = json.loads((d / "start.json").read_text())
    assert first == {k: got[0]["start"][k] for k in ("songs", "at")} and first["at"] == [0, 1]
    assert (d / "audio.pcm").read_bytes() == sound * 2
    assert (d / "trace.jsonl").read_text() == "{}\n"
    events = [json.loads(line) for line in (d / "events.jsonl").read_text().splitlines()]
    assert events[0]["kind"] == "out" and events[0]["m"] == {"type": "listening"}
    assert [e["m"] for e in events if e["kind"] == "log"] == log
    assert [(e["m"]["type"], e["samples"]) for e in events if e["kind"] == "in"] == [("here", 1600), ("end", 3200)]
    assert events[-1]["kind"] == "close" and all(e["t"] >= 0 for e in events)
    until = time.monotonic() + 5
    while not commits and time.monotonic() < until:
        time.sleep(0.02)
    assert commits


@pytest.mark.parametrize("bad", ['"events":' + "[" * 19_000, '"events":7}'])
def test_a_bad_log_is_ignored(tmp_path, bad):
    practise(client(SLOW, recordings=Recordings(tmp_path)), headers(), '{"type":"log",' + bad)
    assert '"kind":"log"' not in (finished(tmp_path) / "events.jsonl").read_text()


@pytest.mark.parametrize("first", [False, True])
def test_nothing_may_be_longer_than_a_log(tmp_path, first):
    """Recorded or not, and before it's listening too."""
    with client(SLOW, recordings=Recordings(tmp_path)).websocket_connect("/practice", headers=headers(None)) as ws:
        ws.send_text(start())
        while not first and ws.receive_json()["type"] != "listening":
            pass
        ws.send_text('{"type":"log","x":"' + "x" * 30_000 + '"}')
        assert closed(ws) == 1008


def test_only_a_log_may_be_long(tmp_path):
    with client(SLOW, recordings=Recordings(tmp_path)).websocket_connect("/practice", headers=headers()) as ws:
        ws.send_text(start(shows_recorded=True))
        ws.send_text(json.dumps({"type": "here", "item": 0, "slide": 0, "x": "x" * 2000}))
        assert closed(ws) == 1008


def test_a_flood_of_logs_closes_it(tmp_path, monkeypatch):
    monkeypatch.setattr("practice.MESSAGES_AHEAD", 50)
    with client(SLOW, recordings=Recordings(tmp_path)).websocket_connect("/practice", headers=headers()) as ws:
        ws.send_text(start(shows_recorded=True))
        while ws.receive_json()["type"] != "listening":
            pass
        for _ in range(200):
            ws.send_text('{"type":"log","events":[]}')
        assert closed(ws) == 1008


def test_a_folder_that_cant_be_made_is_a_practice_unrecorded(tmp_path):
    (tmp_path / "file").write_text("")
    got = practise(client(SLOW, recordings=Recordings(tmp_path / "file")), headers(), bytes(3200))
    assert TOLD not in got and {"type": "audio", "bytes": 3200} in got


def test_words_are_kept_only_once_they_were_told(tmp_path, monkeypatch):
    """The disk takes the folder and nothing else: whatever happens then, the
    songs and what was heard are only there if the app said so."""
    monkeypatch.setattr(recorder.Recordings, "expire", lambda self: 1 / 0)
    # it fails before the engine listens
    got = practise(client(SLOW, recordings=Recordings(tmp_path)), headers(), bytes(3200))
    assert TOLD not in got and {"type": "audio", "bytes": 3200} in got
    until = time.monotonic() + 5
    while list(tmp_path.iterdir()) and time.monotonic() < until:
        time.sleep(0.02)
    assert list(tmp_path.iterdir()) == []


def test_what_was_heard_isnt_left_behind_either(tmp_path, monkeypatch):
    """The engine's trace, on the computer's own disk."""
    beside = tmp_path / "beside"
    beside.mkdir()
    monkeypatch.setattr(recorder.tempfile, "tempdir", str(beside))
    monkeypatch.setattr(recorder.Recordings, "expire", lambda self: 1 / 0)
    seen = []
    real = recorder.Recording.close
    monkeypatch.setattr(
        recorder.Recording, "close", lambda self, *a: (seen.append(self.trace.exists()), real(self, *a))
    )
    practise(client(SLOW, recordings=Recordings(tmp_path / "kept")), headers(), bytes(3200))
    assert seen == [False]
    until = time.monotonic() + 5
    while list(beside.iterdir()) and time.monotonic() < until:
        time.sleep(0.02)
    assert list(beside.iterdir()) == []


@pytest.mark.parametrize("name", ["recording", "recording-end"])
def test_no_more_threads_is_a_practice_unrecorded(tmp_path, monkeypatch, name):
    real = recorder.threading.Thread

    class Thread(real):
        def start(self):
            if self.name == name:
                raise RuntimeError("can't start new thread")
            super().start()

    monkeypatch.setattr(recorder.threading, "Thread", Thread)
    got = practise(client(SLOW, recordings=Recordings(tmp_path)), headers(), bytes(3200))
    assert {"type": "audio", "bytes": 3200} in got


def test_one_too_big_stops_being_kept(tmp_path, monkeypatch):
    monkeypatch.setattr(recorder, "MAX_BYTES", 8000)
    got = practise(client(SLOW, recordings=Recordings(tmp_path)), headers(), *[bytes(3200)] * 4)
    assert got.count({"type": "audio", "bytes": 3200}) == 4
    assert (finished(tmp_path) / "audio.pcm").stat().st_size == 6400


def test_a_disk_that_fails_part_way_doesnt_end_the_practice(tmp_path, monkeypatch, caplog):
    real = recorder.Recording.sound
    # text can't be written as sound: the thread fails on it
    monkeypatch.setattr(recorder.Recording, "sound", lambda self, pcm: real(self, "text"))
    got = practise(client(SLOW, recordings=Recordings(tmp_path)), headers(), bytes(3200), bytes(3200))
    assert TOLD in got and got.count({"type": "audio", "bytes": 3200}) == 2
    assert "practice recording stopped" in caplog.text


def test_a_failing_commit_is_only_logged(tmp_path, caplog):
    def commit():
        raise RuntimeError("amazing grace")

    practise(client(SLOW, recordings=Recordings(tmp_path, commit=commit)), headers(), bytes(3200))
    finished(tmp_path)
    until = time.monotonic() + 5
    while "not committed" not in caplog.text and time.monotonic() < until:
        time.sleep(0.02)
    assert "RuntimeError" in caplog.text and "grace" not in caplog.text


def test_one_that_never_listened_leaves_nothing(tmp_path):
    with client("import time; time.sleep(0.2); sys.exit(1)", recordings=Recordings(tmp_path)).websocket_connect(
        "/practice", headers=headers()
    ) as ws:
        ws.send_text(start(shows_recorded=True))
        assert closed(ws) == 1011
    until = time.monotonic() + 5
    while list(tmp_path.iterdir()) and time.monotonic() < until:
        time.sleep(0.02)
    assert list(tmp_path.iterdir()) == []


def test_one_that_cant_be_deleted_doesnt_keep_the_others(tmp_path, monkeypatch):
    for n in "abc":
        (tmp_path / f"20200101T000000Z-0123abc{n}").mkdir()
    real = recorder.shutil.rmtree
    monkeypatch.setattr(recorder.shutil, "rmtree", lambda d, **k: None if d.name.endswith("ca") else real(d, **k))
    assert Recordings(tmp_path).expire() == 1
    assert [d.name[-1] for d in tmp_path.iterdir()] == ["a"]


def test_only_old_recordings_of_ours_are_deleted(tmp_path):
    def name(days):
        return f"{(datetime.now(UTC) - timedelta(days=days)).strftime(recorder.TIME)}-0123abcd"

    old, new = name(31), name(29)
    others = ["20200101T000000Z-notours!", "notes", "20200101T000000Z-0123abcd.txt"]
    for d in [old, new, *others]:
        (tmp_path / d).mkdir()
        (tmp_path / d / "audio.pcm").write_bytes(b"x")
    (tmp_path / "20200101T000000Z-0123abcd").write_text("a file")
    commits = []
    Recordings(tmp_path, commit=lambda: commits.append(1)).expire()
    left = {p.name for p in tmp_path.iterdir()}
    assert left == {new, *others, "20200101T000000Z-0123abcd"} and commits
