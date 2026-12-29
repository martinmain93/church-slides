"""Practice listening, checked on recordings in real time: does an engine
started for one listener by the speech server (`speech-server/practice.py`)
find the same places as the desktop's own?

    cd sidecar && SPEECH_TOKEN_SECRET=dev uv run --no-sync --with fastapi --with uvicorn \\
        python ../speech-server/serve_local.py 8790
    cd sidecar && SPEECH_TOKEN_SECRET=dev uv run --no-sync python \\
        ../research/eval/run_practice_eval.py --url ws://127.0.0.1:8790 <recording dir>...
    ... --desktop <recording dir>...     # this Mac's own engine, same songs and audio

On Modal, SPEECH_PROXY_TOKEN_FILE holds the proxy token as headers (JSON), as
for scripts/deploy_speech.sh.

Prints wrong-slide (`eval.metrics.wrong_slide_rate`), and how long the
listener took to be ready. `--out` keeps every message, for comparing runs.
"""

import argparse
import json
import os
import struct
import subprocess
import sys
import threading
import time
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "sidecar"), str(ROOT / "speech-server")]

from auto_presenter.eval.metrics import wrong_slide_rate
from auto_presenter.eval.replay import load_recording
from auto_presenter.eval.types import Decision

FRAME = 1600


def songs_of(rec) -> list[dict]:
    """As the web app sends them: without the desktop's leading blank."""
    out = []
    for i in rec.setlist_content:
        blank = 1 if i.slides and not i.slides[0] else 0
        out.append(
            {"title": i.title, "slides": [list(s) for s in i.slides[blank:]], "sections": list(i.slide_sections[blank:])}
        )
    return out


def start_of(rec, at: list[int] | None = None) -> dict:
    """The start message. One of our own practices fetched back says where it
    began (scripts/practice_recordings.py)."""
    config = getattr(rec, "config", None)
    began = config.extra.get("practice_at") if config else None
    at = at or (json.loads(began) if began else None)
    return {"type": "start", "songs": songs_of(rec), **({"at": at} if at else {})}


def pcm_of(path: Path) -> bytes:
    with wave.open(str(path)) as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (16000, 1, 2), path
        return w.readframes(w.getnframes())


def pace(pcm: bytes, send, stop: threading.Event, seconds: float) -> None:
    began = time.monotonic()
    for i in range(0, min(len(pcm), int(seconds * 32000)), FRAME * 2):
        wait = began + (i / 2 + FRAME) / 16000 - time.monotonic()
        if stop.wait(max(0.0, wait)):
            return
        send(pcm[i : i + FRAME * 2])


def modal_proxy() -> dict:
    path = os.environ.get("SPEECH_PROXY_TOKEN_FILE")
    return {k: v for k, v in json.loads(Path(path).read_text()).items() if k.startswith("Modal-")} if path else {}


def through_server(url: str, rec, pcm: bytes, seconds: float, at: list[int] | None = None):
    import tokens
    from websockets.sync.client import connect

    ws = connect(
        f"{url}/practice",
        additional_headers={
            "X-Speech-Token": tokens.mint(os.environ["SPEECH_TOKEN_SECRET"], 3600, "eval", "eval", kind="practice"),
            **modal_proxy(),
        },
        open_timeout=180,  # a GPU may have to start
    )
    asked = time.monotonic()
    ws.send(json.dumps(start_of(rec, at)))
    assert json.loads(ws.recv(timeout=90))["type"] == "listening"
    ready = time.monotonic() - asked
    got, stop = [], threading.Event()
    began = time.monotonic()

    def receive() -> None:
        try:
            for raw in ws:
                got.append((time.monotonic() - began, json.loads(raw)))
        except Exception as exc:
            print("closed:", exc, file=sys.stderr)
        stop.set()

    threading.Thread(target=receive, daemon=True).start()
    pace(pcm, ws.send, stop, seconds)
    ws.send(json.dumps({"type": "end"}))
    ws.close()
    return ready, got


def on_this_mac(rec, pcm: bytes, seconds: float, at: list[int] | None = None):
    """The listener with this Mac's own engine, in its own process."""
    p = subprocess.Popen(
        [sys.executable, __file__, "--child"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        env={**os.environ, "PYTHONPATH": str(ROOT / "sidecar")},
    )

    def send(kind: bytes, body: bytes) -> None:
        p.stdin.write(struct.pack(">cI", kind, len(body)) + body)
        p.stdin.flush()

    asked = time.monotonic()
    send(b"J", json.dumps(start_of(rec, at)).encode())
    assert json.loads(p.stdout.readline())["type"] == "listening"
    ready = time.monotonic() - asked
    got, stop = [], threading.Event()
    began = time.monotonic()

    def receive() -> None:
        for line in p.stdout:
            got.append((time.monotonic() - began, json.loads(line)))
        stop.set()

    threading.Thread(target=receive, daemon=True).start()
    pace(pcm, lambda b: send(b"A", b), stop, seconds)
    p.stdin.close()
    p.wait(20)
    return ready, got


def child() -> None:
    import asyncio

    from auto_presenter import listener
    from auto_presenter.asr.mlx_backend import MLXWhisperBackend
    from auto_presenter.asr.qwen_backend import QwenStreamingBackend

    whisper = MLXWhisperBackend("small.en")
    whisper.warm()
    speech = QwenStreamingBackend(whisper)
    speech.warm()
    out = os.fdopen(os.dup(1), "w", buffering=1)
    os.dup2(2, 1)
    asyncio.run(listener.run(sys.stdin.buffer, lambda m: print(json.dumps(m), file=out, flush=True), speech))
    os._exit(0)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("recordings", nargs="*", type=Path)
    ap.add_argument("--url", default="ws://127.0.0.1:8790")
    ap.add_argument("--desktop", action="store_true")
    ap.add_argument("--child", action="store_true")
    ap.add_argument("--seconds", type=float, default=1e9)
    ap.add_argument("--at", type=int, nargs=2, metavar=("SONG", "SLIDE"), help="where the app says it begins: it sends 0 0")
    ap.add_argument("--out", type=Path)
    a = ap.parse_args()
    if a.child:
        return child()
    rates = []
    for d in a.recordings:
        rec = load_recording(d)
        pcm = pcm_of(d / "audio.wav")
        ready, got = (
            on_this_mac(rec, pcm, a.seconds, a.at) if a.desktop else through_server(a.url, rec, pcm, a.seconds, a.at)
        )
        # the recording's slides count the leading blank
        shift = [1 if i.slides and not i.slides[0] else 0 for i in rec.setlist_content]
        decisions = [
            Decision(t_seconds=t, item_idx=m["item"], slide_idx=m["slide"] + shift[m["item"]])
            for t, m in got
            if m["type"] == "at"
        ]
        end = min(a.seconds, rec.duration_seconds)
        rec.ground_truth = [g for g in rec.ground_truth if g.t_seconds < end]
        rec.duration_seconds = end
        rate = wrong_slide_rate(decisions, rec.ground_truth, rec.deviation_markers, setlist_content=rec.setlist_content)
        rates.append(rate)
        tracks = sum(m["type"] == "track" for _, m in got)
        print(
            f"{d.name}: wrong {rate:.3f}, {len(decisions)} moves, {tracks} tracks, ready in {ready:.1f} s", flush=True
        )
        if a.out:
            a.out.mkdir(parents=True, exist_ok=True)
            name = f"{d.name}.{'desktop' if a.desktop else 'server'}.json"
            (a.out / name).write_text(json.dumps(got))
    if rates:
        print(f"mean wrong {sum(rates) / len(rates):.3f} over {len(rates)}")


if __name__ == "__main__":
    main()
