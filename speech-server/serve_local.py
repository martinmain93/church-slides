"""Run the speech server on this Mac's GPU (MLX on Metal), to check the
protocol end to end without Modal.

    cd sidecar && SPEECH_TOKEN_SECRET=dev uv run --no-sync --with fastapi --with uvicorn \
        python ../speech-server/serve_local.py [port]

Then point the app's engine at ws://127.0.0.1:<port> (default 8790) with a
token from `tokens.py`. PRACTICE_RECORDINGS_DIR, a folder outside this repo:
where practices whose token says `rec` are kept (recorder.py).
"""

import logging
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import uvicorn
from practice import add_practice
from recorder import Recordings
from server import UsageReporter, make_api

from auto_presenter.asr.qwen_backend import QwenStreamingBackend
from auto_presenter.follower import next_line
from auto_presenter.follower.scorer import MLXSpanScorer

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
t = time.monotonic()
backend = QwenStreamingBackend(None)
backend.warm()
secret = os.environ["SPEECH_TOKEN_SECRET"]
# only with USAGE_URL set, to try the reports against a local Church Slides server
reporter = UsageReporter(secret, os.environ["USAGE_URL"]) if os.environ.get("USAGE_URL") else None
api = make_api(
    backend,
    secret=secret,
    gpu="local-mlx",
    load_s=time.monotonic() - t,
    phone_head=next_line.load_head(next_line.QWEN_MODEL_FILE),
    scorer=MLXSpanScorer("mlx-community/whisper-small.en-mlx"),
    reporter=reporter,
)
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8790
folder = os.environ.get("PRACTICE_RECORDINGS_DIR")
if folder and any((p / ".git").exists() for p in (Path(folder).resolve(), *Path(folder).resolve().parents)):
    sys.exit("PRACTICE_RECORDINGS_DIR: not in a git repository: this one is public")
add_practice(api, secret=secret, reporter=reporter, recordings=Recordings(Path(folder)) if folder else None)
uvicorn.run(api, host="127.0.0.1", port=port, log_level="warning")
