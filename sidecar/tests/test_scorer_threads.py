"""Two word timings at once must not abort the engine (mlx-whisper's DTW),
from the span scorer or from Whisper's own transcription."""

import subprocess
import sys
import threading
import time
import types

import numpy as np
import pytest

from auto_presenter.audio.types import AudioFrame

CHECK = """
import threading
import numpy as np
from auto_presenter.asr.mlx_backend import one_word_timing_at_a_time
one_word_timing_at_a_time()
one_word_timing_at_a_time()
from mlx_whisper import timing
x = np.random.default_rng(0).random((40, 400)).astype(np.float32)
def go():
    for _ in range(100):
        timing.dtw(x)
threads = [threading.Thread(target=go) for _ in range(4)]
[t.start() for t in threads]
[t.join() for t in threads]
print("survived")
"""


def test_word_timings_at_the_same_time():
    pytest.importorskip("mlx_whisper")
    # in its own process: the fault is an abort, not an exception
    out = subprocess.run([sys.executable, "-c", CHECK], capture_output=True, text=True, timeout=120)
    assert "survived" in out.stdout, out.stderr[-500:]


def test_both_ways_into_word_timing_take_the_lock(monkeypatch):
    timing = pytest.importorskip("mlx_whisper.timing")
    transcribe = pytest.importorskip("mlx_whisper.transcribe")
    from auto_presenter.asr import mlx_backend
    from auto_presenter.follower import scorer

    def plain(x):
        return x

    class Loaded(Exception):
        pass

    def stop(*_a, **_k):
        raise Loaded

    monkeypatch.setattr(timing, "dtw", plain)
    monkeypatch.setattr("mlx_whisper.transcribe", stop)
    frame = AudioFrame(samples=np.zeros(96000, np.float32), t_start=0.0, t_end=6.0)
    list(mlx_backend.MLXWhisperBackend("small.en").transcribe(iter([frame])))
    assert timing.dtw is not plain

    monkeypatch.setattr(timing, "dtw", plain)
    monkeypatch.setattr(transcribe.ModelHolder, "get_model", stop)
    with pytest.raises(Loaded):
        scorer.MLXSpanScorer("nowhere")._load()
    assert timing.dtw is not plain


def test_the_lock_lets_one_in_at_a_time(monkeypatch):
    """The same without mlx-whisper, so it runs everywhere."""
    from auto_presenter.asr import mlx_backend

    inside, most = [0], [0]

    def dtw(x):
        inside[0] += 1
        most[0] = max(most[0], inside[0])
        time.sleep(0.005)
        inside[0] -= 1
        return x

    whisper, timing = types.ModuleType("mlx_whisper"), types.ModuleType("mlx_whisper.timing")
    whisper.timing, timing.dtw = timing, dtw
    monkeypatch.setitem(sys.modules, "mlx_whisper", whisper)
    monkeypatch.setitem(sys.modules, "mlx_whisper.timing", timing)
    mlx_backend.one_word_timing_at_a_time()
    mlx_backend.one_word_timing_at_a_time()
    threads = [threading.Thread(target=lambda: [timing.dtw(1) for _ in range(5)]) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    assert most == [1]
