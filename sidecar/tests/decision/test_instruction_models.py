"""Catalog structure sanity — every entry has what it needs."""

from __future__ import annotations

from auto_presenter.api_keys import GATEWAY_PROVIDER
from auto_presenter.decision.instruction_models import (
    CATALOG,
    DEFAULT_MODEL_ID,
    find_model,
)


def test_ids_are_unique():
    ids = [m.id for m in CATALOG]
    assert len(ids) == len(set(ids))


def test_entries_have_a_provider_and_base_url():
    for m in CATALOG:
        assert m.provider, f"{m.id} has no provider"
        # the gateway's base URL comes with the organization's key
        assert m.base_url or m.provider == GATEWAY_PROVIDER, f"{m.id} has no base_url"


def test_the_default_runs_through_the_organization():
    """Anyone signed in to an organization gets it with nothing to enter."""
    spec = find_model(DEFAULT_MODEL_ID)
    assert spec is not None and spec.provider == GATEWAY_PROVIDER


def test_every_entry_has_a_label_and_a_note():
    for m in CATALOG:
        assert m.label
        assert m.note


def test_find_model_returns_none_for_an_unknown_id():
    assert find_model("not-a-real-model") is None


def test_find_model_finds_the_default():
    assert find_model(DEFAULT_MODEL_ID) is not None
