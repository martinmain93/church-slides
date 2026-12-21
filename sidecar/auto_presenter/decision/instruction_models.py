"""The catalog of models spoken instructions can run on.

All hosted, all behind the same `GenericLLMBackend` (see
`decision.instructions`): each speaks OpenAI-style `/chat/completions` with
tool calling. The default runs through the organization's AI gateway
(DeepInfra), so a computer signed in to an organization needs no key of its
own; Gemini takes the person's own key.

There is no on-device model any more (2026-12-19). The ollama fallback scored
20/45 on the spoken-request bench where the hosted default scores 45/45, it
needed a separate install and a 2 GB download, and it was rarely running when
it was needed: on 2026-12-19 a live service sent every request to it after the
gateway key lapsed, and every one came back "no action". Without a network,
spoken requests are simply off; the slides still follow the singing.

Adding a model means adding one entry here, and, for the gateway, adding it
to the server's `AI_MODELS.chat`.
"""

from __future__ import annotations

from dataclasses import dataclass

from auto_presenter.api_keys import GATEWAY_PROVIDER


@dataclass(frozen=True)
class InstructionModelSpec:
    """One catalog entry."""

    id: str
    label: str
    #: The exact model string sent to the endpoint.
    model_name: str
    #: Which provider's API this hits, and the base URL of its
    #: OpenAI-compatible endpoint (empty for the gateway: its URL comes with
    #: the organization's key).
    provider: str
    base_url: str = ""
    #: One line shown in the picker: what you get and what it needs.
    note: str = ""


CATALOG: tuple[InstructionModelSpec, ...] = (
    InstructionModelSpec(
        id="deepseek-v4.1-flash",
        label="DeepSeek V4.1 Flash (through your organization)",
        model_name="deepseek-ai/DeepSeek-V4.1-Flash",
        provider=GATEWAY_PROVIDER,
        # 2026-12-19, straight to DeepInfra, two runs of the spoken-request
        # bench (research/eval/bench_spoken_requests.py): 45/45 and 45/45,
        # median 0.63 and 0.65 s a call, no failed calls. Best of 14 models
        # tried (docs/research/SPOKEN_REQUESTS_2026_12.md). Its long, fixed
        # prompt is cached by the provider, so a repeat call costs about a
        # twentieth of the first.
        note="Through your organization's AI: the most accurate and fastest model "
             "measured. Needs the internet during the service.",
    ),
    InstructionModelSpec(
        # The default until 2026-12-19: 44/45 twice at 0.71 s, missing "take
        # the verse down now" both times. Kept for comparison.
        id="gpt-oss-20b",
        label="GPT-OSS 20B (through your organization)",
        model_name="openai/gpt-oss-20b",
        provider=GATEWAY_PROVIDER,
        note="Through your organization's AI. The default before DeepSeek.",
    ),
    InstructionModelSpec(
        id="gemini-flash",
        label="Gemini Flash (Google)",
        model_name="gemini-3.5-flash",
        provider="gemini",
        base_url="https://generativelanguage.googleapis.com/v1beta/openai",
        # Measured 2026-09-03 against a real key: 9/10 on the synthetic
        # command set and 5/5 correctly silent on the non-command calls that
        # completed. The free tier's real throughput is tighter than its
        # documented 15 req/min. See `docs/done/SPOKEN_INSTRUCTIONS.md`.
        note="Your own Gemini API key. Free tier: 15 requests a minute, and 429s "
             "show up well under that. Needs the internet during the service.",
    ),
)


def find_model(model_id: str) -> InstructionModelSpec | None:
    return next((m for m in CATALOG if m.id == model_id), None)


#: What runs unless a developer picks another.
DEFAULT_MODEL_ID = "deepseek-v4.1-flash"
