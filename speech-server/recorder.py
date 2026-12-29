"""Recordings of practices, to find what went wrong in one (README.md,
"Recording our own practices"). Only of accounts the Church Slides server
lists: `practice.py` asks for one when the signed token says `rec: true`.

A folder for each connection, `<UTC time>-<listener>/`:

    meta.json      who (ids, never an email), the build, how it ended
    start.json     the songs and the place, as the engine got them
    audio.pcm      16 kHz mono int16, as it went to the engine
    events.jsonl   {"t", "samples", "kind", "m"} a line: seconds since the
                   engine was listening, audio samples sent to it by then,
                   and a message `out` to the app, `in` from it, or an event
                   of the app's own (`log`)
    trace.jsonl    the engine's own trace (AUTO_PRESENTER_FOLLOWER_TRACE)

Everything here happens on a thread of the recording's own. A disk that fails
or stalls ends the recording, never the practice. The engine writes its trace
beside itself, not here, and it's copied in at the end.
"""

import json
import logging
import queue
import re
import shutil
import tempfile
import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path

log = logging.getLogger("speech_server")

KEEP_DAYS = 30
COMMIT_EVERY_S = 60.0
#: Waiting to be written, past which the disk isn't keeping up: some minutes
#: of sound and messages, and what they may take.
MAX_WAITING = 5000
MAX_WAITING_BYTES = 32_000_000
#: The most one may take. Three hours of sound is a third of it.
MAX_BYTES = 1_000_000_000
#: Nothing at all for this long: whoever held it is gone (a listener is
#: closed after a minute without sound).
ABANDONED_S = 600.0
TIME = "%Y%m%dT%H%M%SZ"
NAME = re.compile(r"(\d{8}T\d{6}Z)-[0-9a-f]{8}")


class Recordings:
    """The folder they're kept in. `commit` makes what's written last (a Modal
    Volume's `commit`)."""

    def __init__(self, folder: Path, *, commit: Callable[[], None] | None = None, build: str | None = None) -> None:
        self.folder, self.build = Path(folder), build
        self._commit = commit

    def commit(self) -> None:
        if self._commit is None:
            return
        try:
            self._commit()
        except Exception as exc:
            # the next one, or the Volume's own, still may
            log.warning("practice recordings not committed: %s", type(exc).__name__)

    def expire(self) -> int:
        """Delete those older than `KEEP_DAYS`, and nothing that isn't ours.
        How many are still there after all."""
        before = datetime.now(UTC) - timedelta(days=KEEP_DAYS)
        old = []
        for d in list(self.folder.iterdir()) if self.folder.is_dir() else []:
            name = NAME.fullmatch(d.name)
            if not name or d.is_symlink() or not d.is_dir():
                continue
            try:
                if datetime.strptime(name[1], TIME).replace(tzinfo=UTC) < before:
                    old.append(d)
            except ValueError:
                pass  # not a time: not ours
        for d in old:
            shutil.rmtree(d, ignore_errors=True)
        if old:
            self.commit()
        left = sum(d.exists() for d in old)
        if left:
            log.warning("%d old practice recordings not deleted", left)
        return left


class Recording:
    """One practice. Its methods only leave things for the thread, so they
    never wait on the disk."""

    def __init__(self, into: Recordings, listener: str, org: str, user: str | None, start: dict) -> None:
        opened = datetime.now(UTC)
        self.folder = into.folder / f"{opened.strftime(TIME)}-{listener[:8]}"
        #: Where the engine writes its trace: this computer's own disk.
        self._beside = Path(tempfile.mkdtemp(prefix="practice-"))
        self.trace = self._beside / "trace.jsonl"
        #: Being written. False until the folder is there, and once it fails.
        self.on = False
        self._into = into
        self._listener = listener
        self._meta = {
            "listener": listener,
            "org": org,
            "user": user,
            "build": into.build,
            "opened": opened.isoformat(timespec="seconds"),
        }
        self._start = start
        self._began = time.monotonic()
        self._told = False
        #: Given to the thread, and written by it.
        self._given = self._written = 0
        self._waiting: queue.Queue[tuple[bytes, bytes] | None] = queue.Queue(MAX_WAITING)
        self._thread = threading.Thread(target=self._run, daemon=True, name="recording")
        self._thread.start()

    def told(self) -> None:
        """The app says it's being recorded, and it's about to listen. Without
        this nothing is kept."""
        self._told = True
        self._began = time.monotonic()

    def sound(self, pcm: bytes) -> None:
        self._put(b"A", pcm)

    def event(self, kind: str, m: dict, samples: int) -> None:
        if not self.on:
            return
        if kind == "log" and m.get("type") == "client":
            self._meta["client"] = m
        row = {"t": round(time.monotonic() - self._began, 3), "samples": samples, "kind": kind, "m": m}
        self._put(b"E", json.dumps(row, separators=(",", ":")).encode() + b"\n")

    def close(self, code: int, samples: int) -> None:
        """It's over, and the engine is gone. Deletes it if nobody was told."""
        self.event("close", {"code": code}, samples)
        self._meta |= {
            "code": code,
            "seconds": round(time.monotonic() - self._began, 1),
            "audio_seconds": round(samples / 16000, 1),
        }
        try:
            self._waiting.put_nowait(None)
        except queue.Full:
            pass  # `on` is off: it ends with what it has
        self.on = False
        try:
            threading.Thread(target=self._finish, daemon=True, name="recording-end").start()
        except RuntimeError as exc:  # no more threads
            self._failed(exc)

    def _put(self, kind: bytes, what: bytes) -> None:
        if not (self.on and self._told):
            return
        self._given += len(what)
        try:
            if self._given > MAX_BYTES or self._given - self._written > MAX_WAITING_BYTES:
                raise queue.Full
            self._waiting.put_nowait((kind, what))
        except queue.Full:
            self.on = False
            log.warning("practice recording stopped listener=%s: too much, or a slow disk", self._listener)

    def _run(self) -> None:
        try:
            self._write()
        except Exception as exc:
            self._failed(exc)
        self.on = False

    def _finish(self) -> None:
        self._thread.join()
        try:
            if self._told:
                self._write_meta()
                if self.trace.exists():
                    shutil.copyfile(self.trace, self.folder / "trace.jsonl")
            else:
                shutil.rmtree(self.folder, ignore_errors=True)
        except Exception as exc:
            self._failed(exc)
        shutil.rmtree(self._beside, ignore_errors=True)
        self._into.commit()

    def _failed(self, exc: Exception) -> None:
        # the kind of failure only: the message could hold their words
        log.warning("practice recording stopped listener=%s: %s", self._listener, type(exc).__name__)

    def _write(self) -> None:
        self.folder.mkdir(parents=True)
        with open(self.folder / "audio.pcm", "wb") as audio, open(self.folder / "events.jsonl", "wb") as events:
            self.on = True
            self._into.expire()
            committed = time.monotonic()
            first = True
            while self.on or not self._waiting.empty():
                try:
                    what = self._waiting.get(timeout=ABANDONED_S)
                except queue.Empty:
                    break
                if what is None:
                    break
                if first:  # they've been told: nothing of theirs is here before
                    first = False
                    (self.folder / "start.json").write_text(json.dumps(self._start))
                    self._write_meta()
                kind, data = what
                self._written += len(data)
                (audio if kind == b"A" else events).write(data)
                if time.monotonic() - committed >= COMMIT_EVERY_S:
                    audio.flush()
                    events.flush()
                    self._into.commit()
                    committed = time.monotonic()

    def _write_meta(self) -> None:
        (self.folder / "meta.json").write_text(json.dumps(dict(self._meta), indent=2))
