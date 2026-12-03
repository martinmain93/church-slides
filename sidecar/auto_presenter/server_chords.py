"""Chord editor request handler: next-chord suggestions.

Editor-time only — the song editor can't be open during a service. The
call goes to a hosted model and blocks for seconds, so it runs off the event
loop; the logic itself lives in `auto_presenter.chords`.
"""

from __future__ import annotations

import asyncio

from websockets.asyncio.server import ServerConnection

from auto_presenter.chords.suggest import suggest
from auto_presenter.protocol import (
    SuggestChordsRequest,
    SuggestChordsResponse,
)
from auto_presenter.server_state import _send


async def _handle_suggest_chords(ws: ServerConnection, msg: SuggestChordsRequest) -> None:
    placements, phrase, error = await asyncio.to_thread(suggest, msg.song_key, list(msg.lines))
    await _send(
        ws,
        SuggestChordsResponse(id=msg.id, placements=placements, phrase=phrase, error=error),
    )

