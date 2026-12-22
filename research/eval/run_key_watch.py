"""Which key does practice listening say a song is played in? Plays each
song of some recordings through the live chord analyser and `ChartKeyWatch`,
as fast as it goes.

    cd sidecar && uv run --no-sync python ../research/eval/run_key_watch.py \\
        <charts.json> <recording dir>...

`charts.json`: {"song title": [24 chord counts], ...}, as the web app's
`chordCounts` gives them. Prints, for each charted song of 40 s or more, when a
key was first named, how many semitones up from the chart, and the key the
whole song's chords fit best: they should agree.
"""

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from run_practice_eval import load_recording, pcm_of

from auto_presenter.audio.types import AudioFrame
from auto_presenter.follower.sheet import key_fit
from auto_presenter.music.analyser import MusicAnalyser
from auto_presenter.music.btc import BtcChordBackend
from auto_presenter.music.chart_key import ChartKeyWatch

STEP = 1600  # 0.1 s


def main() -> None:
    charts = json.loads(Path(sys.argv[1]).read_text())
    backend, named, right = BtcChordBackend(), [], 0
    songs = 0
    for d in map(Path, sys.argv[2:]):
        rec = load_recording(d)
        audio = np.frombuffer(pcm_of(d / "audio.wav"), np.int16).astype(np.float32) / 32768
        marks = sorted(rec.ground_truth, key=lambda g: g.t_seconds)
        runs: list[list] = []
        for i, g in enumerate(marks):
            end = marks[i + 1].t_seconds if i + 1 < len(marks) else len(audio) / 16000
            if runs and runs[-1][0] == g.item_idx:
                runs[-1][2] = end
            else:
                runs.append([g.item_idx, g.t_seconds, end])
        for item, start, end in runs:
            title = rec.setlist_content[item].title
            if end - start < 40 or title not in charts:
                continue
            songs += 1
            x = audio[int(start * 16000) : int(end * 16000)]
            analyser = MusicAnalyser(chords_enabled=True, beats_enabled=False, chord_backend=backend)
            watch, total, first = ChartKeyWatch([charts[title]]), np.zeros(24), None
            for i in range(0, len(x) - STEP, STEP):
                u = analyser.feed(
                    AudioFrame(samples=x[i : i + STEP], t_start=i / 16000, t_end=(i + STEP) / 16000)
                )
                if u is None or u.chord_probs is None:
                    continue
                total += np.nan_to_num(u.chord_probs[:24])
                watch.observe(u.t_end, u.chord_probs)
                if first is None and watch.heard is not None:
                    first = (u.t_end, watch.heard[1])
            whole = int(np.argmax(key_fit(total, np.asarray(charts[title], float))))
            if first:
                named.append(first[0])
                right += first[1] == whole
            said = f"{first[1]:2d} up at {first[0]:.0f} s" if first else "said nothing"
            print(f"{title[:34]:36}{said:18} whole song {whole:2d} up, last {watch.heard and watch.heard[1]}")
    print(f"{len(named)} of {songs} named, {right} right, a median {np.median(named or [0]):.0f} s in")


if __name__ == "__main__":
    main()
