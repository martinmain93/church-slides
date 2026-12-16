"""A weak scorer step seeds no jump off the shown and next slide (`online.JUMP_MIN_SCORE`)."""

from __future__ import annotations

import numpy as np
import pytest

from auto_presenter.follower import online
from auto_presenter.follower.online import OnlineFollower
from auto_presenter.follower.reference import SegmentReference
from auto_presenter.follower.spec import library_spec

SLIDES = [
    [],
    "morning light upon the hills we wake and sing".split(),
    "every field and every tree we rest in you".split(),
    "jesus the name above every other name".split(),
    "faithful through the longest night".split(),
]


@pytest.fixture(autouse=True)
def floor(monkeypatch):
    monkeypatch.setattr(online, "JUMP_MIN_SCORE", -2.0)
    monkeypatch.setattr(online, "JUMP_WEAK_CONFIRM", True)


def follower() -> OnlineFollower:
    sections = ["other:0"] + [f"verse:{i}" for i in range(1, 5)]
    ref = SegmentReference(library_spec(SLIDES), SLIDES, sections)
    f = OnlineFollower(ref)
    f.shown = 1
    return f


def evidence_on(f: OnlineFollower, slide: int) -> np.ndarray:
    v = np.full(f.ref.P, -8.0, np.float32)
    v[f._slide_idx[: f.ref.P] == slide] = 0.0
    return v


def jump_slides(f: OnlineFollower) -> set[int]:
    """Slides holding at least a tenth of the last proposed jump."""
    entries = [e for es in f._jumps.values() for e in es]
    if not entries:
        return set()
    d = entries[-1][1]
    idx = f._slide_idx[: len(d)]
    return {s for s in range(f._n_slides) if d[idx == s].sum() >= 0.1}


def test_defaults_on():
    import importlib

    assert importlib.import_module("auto_presenter.follower.online").TARGETED_JUMP > 0


def test_a_clear_step_may_jump_anywhere():
    f = follower()
    f.push_scored(1.0, 1.5, evidence_on(f, 4), entropy=0.1, best=-0.7)
    assert jump_slides(f) == {4}


def test_a_weak_step_does_not_jump_past_the_next_slide():
    f = follower()
    f.push_scored(1.0, 1.5, evidence_on(f, 4), entropy=0.1, best=-3.1)
    assert 4 not in jump_slides(f)


def test_a_weak_step_may_still_help_the_step_on():
    f = follower()
    f.push_scored(1.0, 1.5, evidence_on(f, 2), entropy=0.1, best=-3.1)
    assert jump_slides(f) == {2}


def test_two_weak_steps_agreeing_may_jump():
    f = follower()
    f.push_scored(1.0, 1.5, evidence_on(f, 4), entropy=0.1, best=-3.1)
    f.push_scored(3.0, 3.5, evidence_on(f, 4), entropy=0.1, best=-3.1)
    assert jump_slides(f) == {4}
