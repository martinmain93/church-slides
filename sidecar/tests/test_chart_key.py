"""The key being played against the song's chart (`music.chart_key`)."""

import numpy as np

from auto_presenter.music.chart_key import ChartKeyWatch

G, Em, C, D = 14, 9, 0, 4  # root * 2, + 1 for a minor
CHART = [0] * 24
for chord, times in ((G, 10), (C, 7), (D, 6), (Em, 5)):
    CHART[chord] = times


def play(watch: ChartKeyWatch, chords: list[int], start: float, seconds: float, sure: float = 0.9) -> float:
    """Two seconds a chord, ten updates a second. Returns when it ended."""
    for i in range(int(seconds * 10)):
        probs = np.full(25, (1 - sure) / 24)
        probs[chords[i // 20 % len(chords)]] = sure
        watch.observe(start + i / 10, probs)
    return start + seconds


def up(semitones: int) -> list[int]:
    return [((c // 2 + semitones) % 12) * 2 + c % 2 for c in (G, C, G, D, Em, C, G, D)]


def test_it_hears_how_far_from_the_chart_the_song_is_played():
    watch = ChartKeyWatch([CHART])
    t = play(watch, up(5), 0, 35)
    assert watch.heard is None  # thirty seconds, and then it has to hold
    t = play(watch, up(5), t, 10)
    assert watch.heard == (0, 5)
    play(watch, up(0), t, 60)  # and a change of key
    assert watch.heard == (0, 0)


def test_it_says_nothing_it_isnt_sure_of():
    watch = ChartKeyWatch([CHART, None, [0] * 23 + [3]])
    play(watch, [G], 0, 60)  # one chord fits several keys
    assert watch.heard is None
    probs = np.zeros(25)
    probs[24], probs[G] = 0.8, 0.2  # no chord, mostly: someone talking
    for i in range(900):
        watch.observe(60 + i / 10, probs)
    assert watch.heard is None
    for item in (1, 2, 7):  # no chart, hardly one, not a song
        watch.item = item
        play(watch, up(2), 200, 60)
        assert watch.heard is None


def test_another_song_starts_again():
    watch = ChartKeyWatch([CHART, CHART])
    play(watch, up(5), 0, 29)
    watch.item = 1
    play(watch, up(5), 29, 20)
    assert watch.heard is None
    play(watch, up(5), 49, 25)
    assert watch.heard == (1, 5)


def test_the_session_feeds_it_the_chords_it_hears(monkeypatch):
    import asyncio
    from types import SimpleNamespace

    from auto_presenter import server_follower
    from auto_presenter.audio.types import AudioFrame
    from auto_presenter.server_state import _state

    probs = np.full(25, 1 / 25)
    update = SimpleNamespace(t_end=0.1, chord_probs=probs, bpm=None)
    seen = []
    watch = SimpleNamespace(observe=lambda t, p: seen.append((t, p)))
    followers = SimpleNamespace(on_frame=lambda *a: None, take_flow=lambda: None)
    monkeypatch.setattr(_state, "tunables", SimpleNamespace(music_change_watch=False))
    monkeypatch.setattr(_state, "matcher", object())
    monkeypatch.setattr(_state, "followers", followers)
    monkeypatch.setattr(_state, "director", SimpleNamespace(mode="active"))
    monkeypatch.setattr(_state, "chart_key", watch)
    monkeypatch.setattr(
        "auto_presenter.server_music._new_analyser", lambda *a: SimpleNamespace(feed=lambda f: update)
    )
    observe = server_follower.follower_frame_observer(asyncio.new_event_loop())
    observe(AudioFrame(samples=np.zeros(1600, np.float32), t_start=0.0, t_end=0.1))
    assert seen == [(0.1, probs)]
