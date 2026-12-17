"""Make real-time evals measure the speech engine the app ships.

On Apple silicon the app transcribes with Qwen3-ASR (`asr_qwen_streaming`).
Without the sidecar's `qwen` extra the engine falls back to Whisper with only
a log warning, so an eval would quietly measure the wrong engine (it did, for
a whole round of real-time runs in December 2026).
"""

from __future__ import annotations

import importlib.util


def require_shipped_speech(backend: str, overrides: dict) -> None:
    """Exit unless the run will transcribe with Qwen, as the Mac app does.

    Runs that choose another engine on purpose pass: `backend` other than
    mlx, or `asr_qwen_streaming=false` among the tunable overrides.
    """
    if backend != "mlx" or overrides.get("asr_qwen_streaming") is False:
        return
    if importlib.util.find_spec("mlx_qwen3_asr") is None:
        raise SystemExit(
            "Qwen3-ASR isn't installed, so this run would measure Whisper, not the app's "
            "speech engine. Install it (cd sidecar && uv pip install -e '.[mlx,qwen]'), or pass "
            "--tunable asr_qwen_streaming=false to measure Whisper on purpose."
        )
