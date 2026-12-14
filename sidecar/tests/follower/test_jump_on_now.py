"""The projection anticipates only the next slide (`online.JUMP_ON_NOW`)."""

from __future__ import annotations

import numpy as np
import pytest

from auto_presenter.follower import online
from auto_presenter.follower.online import OnlineFollower
from auto_presenter.follower.reference import SegmentReference
from auto_presenter.follower.spec import library_spec

#: as imported, before the fixture below sets it
DEFAULT = online.JUMP_ON_NOW

SLIDES = [
    [],
    "morning light upon the hills we wake and sing".split(),
    "every field and every tree we rest in you".split(),
    "jesus the name above every other name".split(),
    "faithful through the longest night".split(),
    "morning light upon the hills we wake and sing".split(),
]


@pytest.fixture(autouse=True)
def on(monkeypatch):
    monkeypatch.setattr(online, "JUMP_ON_NOW", True)


def test_on_by_default():
    assert DEFAULT


def follower() -> OnlineFollower:
    sections = ["other:0"] + [f"verse:{i}" for i in range(1, len(SLIDES))]
    ref = SegmentReference(library_spec(SLIDES), SLIDES, sections)
    return OnlineFollower(ref, identical={1: {5}, 5: {1}})


def on_slide(f: OnlineFollower, slide: int) -> np.ndarray:
    """A belief (cells and wait states) all on `slide`."""
    m = (f._slide_idx == slide).astype(np.float64)
    return m / m.sum()


def test_a_step_on_is_anticipated():
    f = follower()
    f.shown = 2
    assert f._jump_on_now(3, on_slide(f, 2)) == 3


def test_a_jump_seen_only_ahead_waits():
    f = follower()
    f.shown = 2
    assert f._jump_on_now(4, on_slide(f, 2)) == 2
    assert f.jump_waits == 1


def test_a_jump_the_belief_holds_now_is_made():
    f = follower()
    f.shown = 2
    assert f._jump_on_now(4, on_slide(f, 4)) == 4


def test_a_jump_to_a_copy_of_what_leads_now_is_made():
    f = follower()
    f.shown = 3
    assert f._jump_on_now(1, on_slide(f, 5)) == 1


def test_off_the_blank_and_with_nothing_shown_it_stands_aside():
    f = follower()
    f.shown = 0
    assert f._jump_on_now(3, on_slide(f, 0)) == 3
    f.shown = None
    assert f._jump_on_now(3, on_slide(f, 1)) == 3


def test_switched_off_changes_nothing(monkeypatch):
    monkeypatch.setattr(online, "JUMP_ON_NOW", False)
    f = follower()
    f.shown = 2
    assert f._jump_on_now(4, on_slide(f, 2)) == 4
