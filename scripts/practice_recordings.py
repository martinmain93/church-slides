#!/usr/bin/env python3
"""The recorded practices of our own accounts (speech-server/README.md,
"Recording our own practices"): fetch one, see what happened in it, and play
it again.

    scripts/practice_recordings.py staging|production list
    scripts/practice_recordings.py staging|production get <name>|--latest [--out <folder>]
    scripts/practice_recordings.py staging|production delete <name>
    scripts/practice_recordings.py show <folder>

`get` adds `audio.wav` and `recording.json`, for research/eval/run_practice_eval.py
(which has no right answers to score it against: `--out` keeps its messages).
Modal credentials as for scripts/deploy_speech.sh. Recordings hold real songs
and voices, so they never go in this repository, which is public.
"""

import argparse
import json
import re
import subprocess
import sys
import wave
from datetime import datetime, timedelta, timezone
from pathlib import Path

VOLUME = "church-slides-practice-recordings"
OUT = Path.home() / "Development/auto-presenter-research/work/practice/recordings"
#: As speech-server/recorder.py names them.
NAME = re.compile(r"\d{8}T\d{6}Z-[0-9a-f]{8}")
#: speech-server/recorder.py's `KEEP_DAYS`.
KEEP_DAYS = 30
#: Scrolls by hand this close together are one.
SAME_HAND_S = 2.0


def modal(env: str, command: str, *args: str) -> str:
    run = ["uvx", "--from", "modal==1.6.4", "modal", "volume", command, "--env", env, VOLUME, *args]
    done = subprocess.run(run, stdout=subprocess.PIPE, text=True)  # what went wrong is on stderr
    if done.returncode:
        sys.exit(f"modal volume {command} failed")
    return done.stdout


def names(env: str) -> list[str]:
    found = (Path(row["Filename"]).name for row in json.loads(modal(env, "ls", "/", "--json")))
    return sorted(n for n in found if NAME.fullmatch(n))


def checked(name: str) -> str:
    """Only ever a recording's own folder, whatever was typed."""
    if not NAME.fullmatch(name):
        sys.exit(f"not a recording's name: {name}")
    return name


def get(env: str, name: str, out: Path) -> Path:
    out = out.expanduser().resolve()
    # any repository: this one is public, and has other checkouts
    if any((p / ".git").exists() for p in (out, *out.parents)):
        sys.exit("not in a git repository: this one is public")
    out.mkdir(parents=True, exist_ok=True)
    modal(env, "get", "--force", checked(name), str(out))
    convert(out / name)
    return out / name


def convert(d: Path) -> None:
    """`audio.wav`, and the `recording.json` `auto_presenter.eval.replay` reads."""
    pcm = (d / "audio.pcm").read_bytes()
    pcm = pcm[: len(pcm) // 2 * 2]
    with wave.open(str(d / "audio.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(pcm)
    start, meta = (json.loads((d / f"{n}.json").read_text()) for n in ("start", "meta"))
    items = [
        {
            "item_idx": i,
            "song_id": s["id"],
            "title": s["title"],
            # with the blank slide the desktop puts first
            "slides": [[], *s["slides"]],
            "slide_sections": ["other:0", *s["sections"]] if s["sections"] else [],
        }
        for i, s in enumerate(start["songs"])
    ]
    recording = {
        "id": d.name,
        "setlist_id": "practice",
        "started_at_ms": int(datetime.fromisoformat(meta["opened"]).timestamp() * 1000),
        "duration_seconds": len(pcm) / 32000,
        "ground_truth": [],
        "setlist_content": items,
        "notes": "A practice, recorded by the speech server.",
        "config": {"extra": {"practice_at": json.dumps(start["at"])} if start["at"] else {}},
    }
    (d / "recording.json").write_text(json.dumps(recording, indent=2))


def read_events(d: Path) -> list[dict]:
    """In order, with the app's own put when they happened, not when they came."""
    events = []
    for line in (d / "events.jsonl").read_text().splitlines():
        try:
            events.append(json.loads(line))
        except ValueError:
            pass  # cut off part way, by a container that stopped
    # The two clocks differ by a fixed time, and each event took a while to
    # come: the quickest shows the difference.
    ahead = [e["t"] - e["m"]["at"] / 1000 for e in events if e["kind"] == "log" and "at" in e["m"]]
    for e in events:
        if e["kind"] == "log" and "at" in e["m"]:
            e["t"] = max(0.0, e["m"]["at"] / 1000 + min(ahead))
    return sorted(events, key=lambda e: e["t"])


def printable(text: str) -> str:
    """Titles and events are others' text: nothing for the terminal to act on."""
    return "".join(c if c.isprintable() else "?" for c in text)


def timeline(d: Path) -> list[str]:
    start = json.loads((d / "start.json").read_text())
    songs = start["songs"]
    item, slide = start["at"] or (0, 0)

    def part(i: int, s: int) -> str:
        sections = songs[i]["sections"]
        name = sections[s].replace(":", " ") if s < len(sections) else "?"
        return f"{name} (slide {s + 1})"

    lines = []

    def say(t: float, text: str) -> None:
        lines.append(printable(f"{int(t // 60):3d}:{t % 60:04.1f}  {text}"))

    hand_at, bar = -1e9, None
    for e in read_events(d):
        t, kind, m = e["t"], e["kind"], e["m"]
        what = m.get("type")
        if kind == "close":
            say(t, f"listen off ({m['code']})")
        elif kind == "out" and what == "listening":
            say(t, f"listen on: {songs[item]['title']}, {part(item, slide)}")
        elif (kind, what) in (("out", "at"), ("in", "here")):
            to = (int(m["item"]), int(m["slide"]))
            by = " by hand" if what == "here" else ""
            if to[0] != item:
                say(t, f"opened{by} {songs[to[0]]['title']}, {part(*to)}")
            else:
                # an instrumental between two verses isn't another part
                sung = [i for i, words in enumerate(songs[item]["slides"]) if words and i > slide]
                if to[1] not in (slide, slide + 1, *sung[:1]):
                    say(t, f"moved{by} {part(item, slide)} -> {part(*to)}")
            item, slide = to
        elif kind == "log" and what == "hand":
            if t - hand_at > SAME_HAND_S:
                say(t, "scrolled by hand")
            hand_at = t
        elif kind == "log" and what == "bar":
            now = (m.get("on"), m.get("slide"))
            if now != bar:
                bar, where = now, now[1]
                known = isinstance(where, int) and 0 <= where < len(songs[item]["slides"])
                beside = f": {part(item, where)}" if known else ""
                say(t, f"bar on{beside}" if now[0] else "bar off")
        elif kind == "log" and what not in ("client", "track", "scroll"):
            more = " ".join(f"{k}={v}" for k, v in m.items() if k not in ("type", "at"))
            say(t, f"{what} {more}".rstrip())
    return lines


def late(name: str) -> str:
    """The speech server deletes them; one with no such job (an older build) doesn't."""
    made = datetime.strptime(name.split("-")[0], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
    old = datetime.now(timezone.utc) - made > timedelta(days=KEEP_DAYS + 2)
    return "  should be gone: delete it" if old else ""


def show(d: Path) -> None:
    meta = json.loads((d / "meta.json").read_text())
    client = meta.get("client", {})
    sound, app = meta.get("audio_seconds", "?"), client.get("version", "?")
    print(printable(f"{d.name}: {sound} s of sound, server {meta['build']}, app {app}"))
    print("\n".join(timeline(d)))
    if not client:
        print("(no events from the app: scrolls, taps and the bar aren't here)")


def main() -> None:
    if sys.argv[1:2] == ["show"]:
        ap = argparse.ArgumentParser(prog="practice_recordings.py show")
        ap.add_argument("folder", type=Path)
        return show(ap.parse_args(sys.argv[2:]).folder)
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("env", choices=["staging", "production"])
    sub = ap.add_subparsers(dest="command", required=True)
    sub.add_parser("list")
    g = sub.add_parser("get")
    which = g.add_mutually_exclusive_group(required=True)
    which.add_argument("name", nargs="?")
    which.add_argument("--latest", action="store_true")
    g.add_argument("--out", type=Path, default=OUT)
    sub.add_parser("delete").add_argument("name")
    a = ap.parse_args()
    if a.command == "list":
        print("\n".join(n + late(n) for n in names(a.env)) or "none")
    elif a.command == "get":
        if a.latest and not (found := names(a.env)):
            sys.exit("no recordings")
        print(get(a.env, found[-1] if a.latest else a.name, a.out))
    else:
        modal(a.env, "rm", "-r", checked(a.name))


if __name__ == "__main__":
    main()
