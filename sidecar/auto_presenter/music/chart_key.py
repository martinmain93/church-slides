"""Which key a song is being played in, against its chord chart: how many
semitones the playing is from the chart's written chords.

The chords heard over the last `WINDOW_S` (BTC's, root and major or minor) are
compared with how often the chart writes each, in all twelve keys. It answers
only when one key fits well (`MIN_FIT`), clearly better than the next
(`MIN_LEAD`), for `HOLD_S`, while chords are clearly heard (`MIN_HARMONY`):
relatives and neighbours share most of their chords, and a wrong "you're in C"
is worse than none.

Measured 2026-12-22 on 13 charted songs in the church's own recordings (bands,
and one voice with a guitar), replayed through the live analyser: 11 named a
key, a median 40 s into the song, all 11 the key the whole song reads as; 2
stayed silent. Without `MIN_HARMONY` a recording whose chords the analyser
hardly hears named a wrong one.
"""

from __future__ import annotations

from collections import deque

import numpy as np

from auto_presenter.follower.sheet import key_fit

WINDOW_S = 30.0
HOLD_S = 10.0
STEP_S = 1.0
MIN_FIT = 0.8
MIN_LEAD = 0.2
MIN_HARMONY = 0.5
#: A chart with fewer chords than this says too little about its key.
MIN_CHORDS = 6


class ChartKeyWatch:
    """`charts`: for each song, how often its chart writes each chord, as 24
    counts (root * 2, + 1 for a minor), or None for a song with no chart.
    `observe` runs on the capture thread, the rest on the event loop."""

    def __init__(self, charts: list[list[float] | None], item: int = 0) -> None:
        self._charts = [
            np.asarray(c, np.float64) if c is not None and sum(c) >= MIN_CHORDS else None for c in charts
        ]
        self.item = item
        #: (item, semitones up from its chart, 0-11), once it's sure.
        self.heard: tuple[int, int] | None = None
        self._reset(item)

    def _reset(self, item: int) -> None:
        self._in = item
        self._rows: deque[tuple[float, np.ndarray]] = deque()
        self._sum = np.zeros(25)
        self._next = 0.0
        self._maybe: tuple[int, float] | None = None

    def observe(self, t: float, probs: np.ndarray | None) -> None:
        """One analyser update at audio time `t`: BTC's 25 classes, no-chord last."""
        item = self.item
        if item != self._in:
            self._reset(item)
        chart = self._charts[item] if 0 <= item < len(self._charts) else None
        if chart is None or probs is None:
            return
        p = np.asarray(probs, np.float64)
        self._rows.append((t, p))
        self._sum += p
        while self._rows[0][0] < t - WINDOW_S:
            self._sum -= self._rows.popleft()[1]
        if t < self._next or t - self._rows[0][0] < WINDOW_S - STEP_S:
            return
        self._next = t + STEP_S
        shift = self._sure(chart)
        if shift is None:
            self._maybe = None
        elif self._maybe is None or self._maybe[0] != shift:
            self._maybe = (shift, t)
        elif t - self._maybe[1] >= HOLD_S:
            self.heard = (item, shift)

    def _sure(self, chart: np.ndarray) -> int | None:
        if 1.0 - self._sum[24] / len(self._rows) < MIN_HARMONY:
            return None
        fit = key_fit(self._sum[:24], chart)
        second, best = np.sort(fit)[-2:]
        return int(np.argmax(fit)) if best >= MIN_FIT and best - second >= MIN_LEAD else None
