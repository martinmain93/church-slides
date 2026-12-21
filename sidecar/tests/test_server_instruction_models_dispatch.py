"""Dispatch tests for the spoken-instructions model catalog handlers.

Written alongside fixing a real bug: `SetSpokenInstructionsRequest` was
defined, imported, and dispatched on, but never added to the `ClientMessage`
union the server actually validates incoming frames against — so no real
client message of that kind could ever arrive, even though a test that
called the handler directly (bypassing validation, as tests calling
`_handle_*` functions by name always do) would look like it worked. See
`test_protocol.py::test_every_message_is_reachable_through_a_union`, which
catches that class of bug generically. These tests exercise the handlers
themselves — the two together are what "this actually works end to end"
requires.
"""

from __future__ import annotations

import json

import pytest

from auto_presenter import server_instructions as server_mod
from auto_presenter.decision.instruction_models import DEFAULT_MODEL_ID
from auto_presenter.decision.instructions import (
    BackendUnavailable,
    GenericLLMBackend,
    InstructionEngine,
)
from auto_presenter.protocol import (
    ListInstructionModelsRequest,
    SetInstructionModelApiKeyRequest,
    SetInstructionModelRequest,
)


class _FakeWS:
    def __init__(self) -> None:
        self.sent: list[dict] = []

    async def send(self, payload: str) -> None:
        self.sent.append(json.loads(payload))


@pytest.fixture(autouse=True)
def _isolated_state(tmp_path, monkeypatch):
    """Keep every test off the real app data dir and the real organization key."""
    monkeypatch.setattr(
        "auto_presenter.api_keys.app_data_dir", lambda: tmp_path
    )
    monkeypatch.delenv("AUTO_PRESENTER_GROQ_API_KEY", raising=False)
    monkeypatch.delenv("AUTO_PRESENTER_GEMINI_API_KEY", raising=False)
    monkeypatch.setattr(server_mod._state, "instruction_model_id", DEFAULT_MODEL_ID)
    monkeypatch.setattr(server_mod._state, "spoken_instructions_enabled", False)
    monkeypatch.setattr(server_mod._state, "instruction_engine", None)
    monkeypatch.setattr(server_mod, "gateway_for", lambda _p: None)


_ORG = lambda _p: ("https://api.test/ai/v1", "csa_k")  # noqa: E731 - signed in to an organization


class TestListInstructionModels:
    @pytest.mark.asyncio
    async def test_reports_every_catalog_entry_and_the_active_id(self):
        ws = _FakeWS()
        await server_mod._handle_list_instruction_models(ws, ListInstructionModelsRequest(id=1))
        body = ws.sent[0]
        assert body["kind"] == "list_instruction_models_response"
        assert body["active_model_id"] == DEFAULT_MODEL_ID
        ids = {m["id"] for m in body["models"]}
        assert ids == {"deepseek-v4.1-flash", "gpt-oss-20b", "gemini-flash"}

    @pytest.mark.asyncio
    async def test_hosted_models_report_whether_a_key_is_on_file(self, monkeypatch):
        from auto_presenter.api_keys import GATEWAY_PROVIDER, save_key

        # a Groq key saved by an older version doesn't count; the organization's allowance does
        save_key("groq", "gk_test")
        monkeypatch.setattr(server_mod, "gateway_for", lambda _p: None)
        ws = _FakeWS()
        await server_mod._handle_list_instruction_models(ws, ListInstructionModelsRequest(id=1))
        entries = [m for m in ws.sent[0]["models"] if m["provider"] == GATEWAY_PROVIDER]
        assert entries and entries[0]["has_api_key"] is False
        monkeypatch.setattr(server_mod, "gateway_for", _ORG)
        ws = _FakeWS()
        await server_mod._handle_list_instruction_models(ws, ListInstructionModelsRequest(id=1))
        entries = [m for m in ws.sent[0]["models"] if m["provider"] == GATEWAY_PROVIDER]
        assert entries[0]["has_api_key"] is True


class TestSetInstructionModel:
    @pytest.mark.asyncio
    async def test_switches_the_active_model(self):
        ws = _FakeWS()
        await server_mod._handle_set_instruction_model(
            ws, SetInstructionModelRequest(id=1, model_id="gpt-oss-20b")
        )
        assert server_mod._state.instruction_model_id == "gpt-oss-20b"
        assert ws.sent[0]["kind"] == "pong"

    @pytest.mark.asyncio
    async def test_rejects_an_unknown_model_id_without_changing_state(self):
        ws = _FakeWS()
        await server_mod._handle_set_instruction_model(
            ws, SetInstructionModelRequest(id=1, model_id="not-a-real-model")
        )
        assert server_mod._state.instruction_model_id == DEFAULT_MODEL_ID
        assert ws.sent[0]["kind"] == "error"

    @pytest.mark.asyncio
    async def test_rebuilds_the_engine_immediately_if_already_enabled(self, monkeypatch):
        monkeypatch.setattr(server_mod, "gateway_for", _ORG)
        monkeypatch.setattr(server_mod._state, "spoken_instructions_enabled", True)
        monkeypatch.setattr(
            server_mod._state, "instruction_engine", InstructionEngine(backend=None)
        )
        ws = _FakeWS()
        await server_mod._handle_set_instruction_model(
            ws, SetInstructionModelRequest(id=1, model_id="gpt-oss-20b")
        )
        # A fresh, real engine on the new model, not the placeholder.
        engine = server_mod._state.instruction_engine
        assert engine is not None and isinstance(engine.backend, GenericLLMBackend)
        assert engine.backend.model == "openai/gpt-oss-20b"

    @pytest.mark.asyncio
    async def test_does_not_build_an_engine_if_the_feature_is_off(self):
        ws = _FakeWS()
        await server_mod._handle_set_instruction_model(
            ws, SetInstructionModelRequest(id=1, model_id="gpt-oss-20b")
        )
        assert server_mod._state.instruction_engine is None


class TestSetInstructionModelApiKey:
    @pytest.mark.asyncio
    async def test_saves_the_key(self):
        from auto_presenter.api_keys import get_key

        ws = _FakeWS()
        await server_mod._handle_set_instruction_model_api_key(
            ws, SetInstructionModelApiKeyRequest(id=1, provider="groq", api_key="gk_new")
        )
        assert get_key("groq") == "gk_new"
        assert ws.sent[0]["kind"] == "pong"

    @pytest.mark.asyncio
    async def test_rebuilds_the_engine_when_the_active_hosted_model_gets_its_key(
        self, monkeypatch
    ):
        monkeypatch.setattr(server_mod._state, "instruction_model_id", "gemini-flash")
        monkeypatch.setattr(server_mod._state, "spoken_instructions_enabled", True)
        monkeypatch.setattr(server_mod._state, "instruction_engine", None)
        ws = _FakeWS()
        await server_mod._handle_set_instruction_model_api_key(
            ws, SetInstructionModelApiKeyRequest(id=1, provider="gemini", api_key="gm_new")
        )
        assert server_mod._state.instruction_engine is not None

    @pytest.mark.asyncio
    async def test_does_not_rebuild_for_a_different_providers_key(self, monkeypatch):
        monkeypatch.setattr(server_mod._state, "instruction_model_id", "gemini-flash")
        monkeypatch.setattr(server_mod._state, "spoken_instructions_enabled", True)
        monkeypatch.setattr(server_mod._state, "instruction_engine", None)
        ws = _FakeWS()
        await server_mod._handle_set_instruction_model_api_key(
            ws, SetInstructionModelApiKeyRequest(id=1, provider="groq", api_key="gk_new")
        )
        assert server_mod._state.instruction_engine is None


def test_the_default_is_deepseek_through_the_organization(monkeypatch):
    monkeypatch.setattr(server_mod, "gateway_for", _ORG)
    backend = server_mod._build_instruction_backend(DEFAULT_MODEL_ID)
    assert isinstance(backend, GenericLLMBackend)
    assert backend.model == "deepseek-ai/DeepSeek-V4.1-Flash"


def test_no_organization_and_no_key_means_no_backend_and_off_by_default(monkeypatch):
    """No on-device model any more: with nothing to call, there is no
    backend, and a service that never chose starts with spoken requests off."""
    monkeypatch.setattr(server_mod, "get_instruction_api_key", lambda _p: None)
    assert server_mod._build_instruction_backend(DEFAULT_MODEL_ID) is None
    assert server_mod.apply_session_spoken_instructions(None) is False


def test_signed_in_to_an_organization_turns_it_on_by_default(monkeypatch):
    monkeypatch.setattr(server_mod, "gateway_for", _ORG)
    assert server_mod.apply_session_spoken_instructions(None) is True
    assert server_mod._state.instruction_engine is not None
    # A saved "off" still wins.
    assert server_mod.apply_session_spoken_instructions(False) is False


def test_the_organizations_key_is_read_afresh_on_every_call(monkeypatch):
    """Its key lasts 15 minutes and the app renews it under a running engine.

    Live 2026-12-19: the engine kept the key it was built with, the gateway
    refused it (401) from then on, and every spoken request — "Go to the
    first slide of Holy Forever" — read as "no action".
    """
    from auto_presenter.decision import instructions as ins

    keys = iter([("https://api.test/ai/v1", "csa_old"), ("https://api.test/ai/v1", "csa_new")])
    current = {"where": next(keys)}
    monkeypatch.setattr(server_mod, "gateway_for", lambda _p: current["where"])
    used: list[str | None] = []

    class _Resp:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    def fake_post(url, payload, *, api_key=None, timeout_seconds=None):
        used.append(api_key)
        return _Resp()

    monkeypatch.setattr(ins, "open_json_post", fake_post)
    monkeypatch.setattr(ins, "read_json", lambda _r: {"choices": [{"message": {}}]})

    backend = server_mod._build_instruction_backend(DEFAULT_MODEL_ID)
    assert isinstance(backend, GenericLLMBackend)
    context = ins.InstructionContext(items=(), current_item_idx=0)
    backend.decide_strict("go to the chorus", context)
    current["where"] = next(keys)  # renewed by the app
    backend.decide_strict("go to the chorus", context)
    assert used == ["csa_old", "csa_new"]

    current["where"] = None  # signed out mid-service: a failed call, not a refusal
    with pytest.raises(BackendUnavailable):
        backend.decide_strict("go to the chorus", context)
