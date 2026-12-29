"""scripts/practice_recordings.py: a practice fetched back can be played
again, and read as a timeline."""

from __future__ import annotations

import importlib.util
import json
import wave
from datetime import UTC, datetime
from pathlib import Path

import pytest

from auto_presenter.eval.replay import load_recording

ROOT = Path(__file__).resolve().parents[2]
NAME = "20261223T140000Z-0123abcd"


def _load(path: Path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


pr = _load(ROOT / "scripts" / "practice_recordings.py")

SONGS = [
    {
        "id": "0",
        "title": "Amazing Grace",
        "slides": [["amazing", "grace"], [], ["how", "sweet"], ["i", "once"]],
        "sections": ["verse:1", "instrumental:1", "verse:2", "verse:3"],
    },
    {"id": "1", "title": "Holy, Holy, Holy", "slides": [["holy"]], "sections": []},
]


def out(t, **m):
    return {"t": t, "samples": 0, "kind": "out", "m": m}


def logged(came, at, **m):
    return {"t": came, "samples": 0, "kind": "log", "m": {**m, "at": 1_000_000 + at * 1000}}


EVENTS = [
    out(0, type="listening"),
    logged(0.1, 0.1, type="client", version="1.0.0"),
    out(1, type="at", item=0, slide=0),
    logged(3, 2.5, type="bar", on=True, slide=0),
    logged(3, 2.6, type="bar", on=True, slide=0),
    logged(3, 2.7, type="scroll", y=10),
    out(4, type="at", item=0, slide=2),  # past the instrumental: the next part
    out(5, type="track", item=0, word=3.0),
    out(6, type="at", item=0, slide=3),
    out(65, type="at", item=0, slide=0),
    logged(71, 70.0, type="hand"),
    logged(71, 70.5, type="hand"),
    logged(72, 71.5, type="tap", following=False),
    logged(73, 72.5, type="bar", on=False, slide=None),
    out(80, type="at", item=1, slide=0),
    {"t": 90, "samples": 0, "kind": "in", "m": {"type": "here", "item": 0, "slide": 2}},
    {"t": 95, "samples": 0, "kind": "close", "m": {"code": 1000}},
]


@pytest.fixture
def folder(tmp_path):
    d = tmp_path / NAME
    d.mkdir()
    (d / "start.json").write_text(json.dumps({"songs": SONGS, "at": [0, 1]}))
    (d / "meta.json").write_text(json.dumps({"build": "b1", "opened": "2026-12-23T14:00:00+00:00"}))
    (d / "audio.pcm").write_bytes(bytes(32000) + b"x")  # cut off mid-sample
    (d / "events.jsonl").write_text("\n".join(map(json.dumps, EVENTS)) + '\n{"t": 9')
    return d


def test_it_can_be_played_again(folder):
    pr.convert(folder)
    rec = load_recording(folder)
    assert (rec.id, rec.duration_seconds, rec.ground_truth) == (NAME, 1.0, [])
    assert rec.started_at_ms == 1_798_034_400_000
    first, second = rec.setlist_content
    assert first.slides == [[], *SONGS[0]["slides"]]
    assert first.slide_sections == ["other:0", *SONGS[0]["sections"]]
    assert second.slides == [[], ["holy"]] and second.slide_sections == []
    with wave.open(rec.audio_path) as w:
        assert w.getparams()[:4] == (1, 2, 16000, 16000)


def test_the_start_is_sent_again_as_it_was(folder):
    pr.convert(folder)
    player = _load(ROOT / "research" / "eval" / "run_practice_eval.py")
    again = player.start_of(load_recording(folder))
    assert again["at"] == [0, 1]
    assert [s["slides"] for s in again["songs"]] == [s["slides"] for s in SONGS]


def test_the_timeline(folder):
    assert pr.timeline(folder) == [
        "  0:00.0  listen on: Amazing Grace, instrumental 1 (slide 2)",
        "  0:01.0  moved instrumental 1 (slide 2) -> verse 1 (slide 1)",
        "  0:02.5  bar on: verse 1 (slide 1)",
        "  1:05.0  moved verse 3 (slide 4) -> verse 1 (slide 1)",
        "  1:10.0  scrolled by hand",
        "  1:11.5  tap following=False",
        "  1:12.5  bar off",
        "  1:20.0  opened Holy, Holy, Holy, ? (slide 1)",
        "  1:30.0  opened by hand Amazing Grace, verse 2 (slide 3)",
        "  1:35.0  listen off (1000)",
    ]


@pytest.mark.parametrize("name", ["/", "", "..", f"{NAME}/..", f"/{NAME}"])
def test_only_a_recording_can_be_named(name):
    with pytest.raises(SystemExit):
        pr.checked(name)


def test_never_into_the_repository(monkeypatch):
    monkeypatch.setattr(pr, "modal", lambda *a: pytest.fail("fetched"))
    with pytest.raises(SystemExit):
        pr.get("staging", NAME, ROOT / "work")


def test_the_list_marks_one_past_its_time():
    assert pr.late("20200101T000000Z-0123abcd")
    assert not pr.late(f"{datetime.now(UTC):%Y%m%dT%H%M%SZ}-0123abcd")
