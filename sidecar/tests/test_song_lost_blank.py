"""Blank when the words leave the song on screen and the follower stops hearing it."""

from __future__ import annotations

from types import SimpleNamespace

from auto_presenter import server_library
from auto_presenter.server_state import _state


def _followers(unheard: int):
    song = SimpleNamespace(follower=SimpleNamespace(unheard_steps=unheard))
    return SimpleNamespace(songs={0: song})


def test_lost_needs_the_follower_to_agree(monkeypatch):
    watcher = SimpleNamespace(lost=True)
    monkeypatch.setattr(_state, "followers", _followers(server_library.LOST_UNHEARD_STEPS))
    assert server_library._song_lost(watcher, 0)
    monkeypatch.setattr(_state, "followers", _followers(server_library.LOST_UNHEARD_STEPS - 1))
    assert not server_library._song_lost(watcher, 0)


def test_not_lost_without_the_words_or_a_song_on_screen(monkeypatch):
    monkeypatch.setattr(_state, "followers", _followers(9))
    assert not server_library._song_lost(SimpleNamespace(lost=False), 0)
    assert not server_library._song_lost(SimpleNamespace(lost=True), None)


def test_without_a_follower_the_words_decide(monkeypatch):
    monkeypatch.setattr(_state, "followers", None)
    assert server_library._song_lost(SimpleNamespace(lost=True), 0)
