"""Whisper as a scorer of the words the follower expects.

Instead of transcribing freely, encode the trailing window once and ask the
decoder how probable each *expected* span of the song's slide words is — a
teacher-forced pass, no decoding, so nothing to hallucinate and no stability
margin to wait out. Every distinct span of the current song is scored each
step: limiting it to the follower's own candidates cost 0.03-0.06 wrong-slide
in the spike, because scoring everything also says where the band is *not*.

Three things make that affordable on the GPU queue it shares with
transcription (measured, 160 spans of What A Beautiful Name, this Mac):

* the encoder runs on the 6 s actually used, not 30 s padded (whisper.cpp's
  "audio context"): ~40 ms;
* the audio's cross-attention keys and values are computed **once per
  window** and broadcast over every span — computed per span they were 80%
  of the cost (1128 ms -> 372 ms, identical scores);
* spans are batched by token length (no padding) and the vocabulary
  projection runs only at the positions that are scored.

Teacher forcing scores the window from its *start*, so a span's score
describes when it was sung, not the window's end. The best span is placed by
Whisper's own word timing (DTW over the alignment heads' cross-attention,
as `mlx_whisper.timing.find_alignment` does) — 0.28 s median error against
1.2 s for a flat offset.

`Scorer` is the seam for other backends (a CPU scorer for Intel and Windows
is the next step); `MLXSpanScorer` shares the model instance transcription
already holds (`mlx_whisper`'s `ModelHolder`), so it costs no extra memory.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Protocol

import numpy as np

from auto_presenter.follower import score as sc

#: Words per candidate span: long enough to name a line, short enough that a
#: 6 s window holds one.
SPAN_WORDS = 6
#: Seconds of audio scored per step.
WINDOW_S = 6.0


def spans_for(slides: list[list[str]], span_words: int = SPAN_WORDS) -> dict[tuple[int, int], str]:
    """(slide, word index) -> the span of up to `span_words` words ending there."""
    out = {}
    for si, sw in enumerate(slides):
        w = [x for x in (sc.norm(t) for t in sw) if x]
        for j in range(len(w)):
            out[(si, j)] = " ".join(w[max(0, j - span_words + 1) : j + 1])
    return out



def prefix_runs(
    toks: list[list[int]],
) -> tuple[list[tuple[int, ...]], dict[tuple[int, ...], tuple[int, ...]]]:
    """The token sequences to run (none a prefix of another) and, for every
    requested sequence, the run that scores it."""
    runs: list[tuple[int, ...]] = []
    owner: dict[tuple[int, ...], tuple[int, ...]] = {}
    for t in sorted({tuple(t) for t in toks if t}, key=len, reverse=True):
        if t in owner:
            continue  # a prefix of a longer run
        runs.append(t)
        for k in range(1, len(t) + 1):
            owner.setdefault(t[:k], t)
    return runs, owner

@dataclass
class ScoreResult:
    #: Mean log-probability per token, per span (same order as the request).
    scores: np.ndarray
    #: Index of the best span.
    best: int
    #: When the best span's last word started, seconds from the window's start.
    place_s: float
    timings: dict[str, float] = field(default_factory=dict)


class Scorer(Protocol):
    def score(
        self,
        audio_16k: np.ndarray,
        spans: list[str],
        place_among: int | None = None,
        t_end: float | None = None,
    ) -> ScoreResult | None:
        """`t_end`: the session's audio clock at the window's end, for a
        scorer that has the audio already (the speech server's,
        `asr.remote_backend.RemoteSpanScorer`); the others score `audio_16k`."""
        ...


#: Spans decoded together: bounds the scorer's peak memory.
SCORE_CHUNK = 64
#: Span texts whose tokens are kept; past it the cache starts again.
TOKEN_CACHE_MAX = 20_000


class MLXSpanScorer:
    """Teacher-forced span scoring on Apple silicon (mlx-whisper)."""

    def __init__(self, repo: str, audio_ctx: int = int(WINDOW_S * 50)) -> None:
        #: The exact path/repo string transcription loads, so `ModelHolder`
        #: hands back the same model instance.
        self.repo = repo
        self.audio_ctx = audio_ctx
        self._model = None
        self._tok = None
        self._sot: list[int] = []
        self._cache: dict[str, list[int]] = {}
        #: audio_ctx -> a scorer sharing this model for other lengths (`word_starts`)
        self._siblings: dict[int, MLXSpanScorer] = {}

    def _load(self):
        if self._model is None:
            import mlx.core as mx
            from mlx_whisper.tokenizer import get_tokenizer
            from mlx_whisper.transcribe import ModelHolder

            from auto_presenter.asr.mlx_backend import _configure_mlx_memory, one_word_timing_at_a_time

            _configure_mlx_memory()
            one_word_timing_at_a_time()
            self._model = ModelHolder.get_model(self.repo, mx.float16)
            multi = bool(getattr(self._model, "is_multilingual", False))
            self._tok = get_tokenizer(multi, language="en" if multi else None, task="transcribe")
            self._sot = list(self._tok.sot_sequence_including_notimestamps)
        return self._model

    def tokens(self, text: str) -> list[int]:
        if text not in self._cache:
            if len(self._cache) >= TOKEN_CACHE_MAX:  # a speech server's day of streams
                self._cache.clear()
            self._cache[text] = self._tok.encode(" " + text.strip())
        return self._cache[text]

    def _encode(self, audio_16k: np.ndarray):
        import mlx.core as mx
        import mlx.nn as nn
        from mlx_whisper.audio import log_mel_spectrogram, pad_or_trim

        model = self._model
        mel = log_mel_spectrogram(mx.array(audio_16k.astype(np.float32)), n_mels=model.dims.n_mels)
        mel = pad_or_trim(mel, 2 * self.audio_ctx, axis=-2)[None].astype(mx.float16)
        enc = model.encoder
        x = nn.gelu(enc.conv1(mel))
        x = nn.gelu(enc.conv2(x))
        x = x + enc._positional_embedding[: x.shape[1]]
        for block in enc.blocks:
            x, _, _ = block(x)
        return enc.ln_post(x)

    def score(
        self,
        audio_16k: np.ndarray,
        spans: list[str],
        place_among: int | None = None,
        t_end: float | None = None,
    ) -> ScoreResult | None:
        """`place_among`: time the best of the first N spans only (others ride along).

        Only the GPU work holds `GPU_LOCK` (on the speech server every stream
        waits on it): tokens and runs are worked out before, the timing's
        median filter and DTW after. `timings["total"]` is the time under the
        lock."""
        if not spans:
            return None
        from auto_presenter.asr.mlx_backend import GPU_LOCK

        if self._model is None:
            with GPU_LOCK:
                self._load()
        toks = [self.tokens(s) for s in spans]
        # A span whose tokens begin another span's is scored by that one: the
        # decoder is causal, so the longer span's first tokens' log-probabilities
        # are the shorter's (as `OnnxSpanScorer`). A line's first few spans are
        # prefixes of its sixth: ~25% fewer token positions on real songs.
        runs, owner = prefix_runs(toks)
        with GPU_LOCK:
            t0 = time.perf_counter()
            xa, cross, per_token = self._run_tokens(audio_16k, runs)
            scores = np.asarray(
                [per_token[owner[tuple(t)]][: len(t)].mean() if t else -20.0 for t in toks],
                np.float32,
            )
            t1 = time.perf_counter()
            best = int(np.argmax(scores[: place_among or len(spans)]))
            weights = self._place_weights(xa, cross, toks[best])
            t2 = time.perf_counter()
        place = self._place_from(weights, toks[best], spans[best])
        t3 = time.perf_counter()
        return ScoreResult(
            scores,
            best,
            place,
            {"score": t1 - t0, "place": t3 - t1, "total": t2 - t0, "after_lock": t3 - t2},
        )

    def _run_tokens(self, audio_16k: np.ndarray, runs: list[tuple[int, ...]]):
        """(audio features, each block's cross-attention keys and values, each
        run's per-token log-probabilities) for this audio, under the lock.

        Runs of every length share batches: sorted by length and right-padded
        to the longest in their batch (the causal decoder's real positions
        can't see the padding), and only real positions reach the
        vocabulary-wide projection. One graph per batch instead of one per
        token length."""
        import mlx.core as mx

        model = self._model
        dec = model.decoder
        xa = self._encode(audio_16k)
        cross = [(blk.cross_attn.key(xa), blk.cross_attn.value(xa)) for blk in dec.blocks]
        n0 = len(self._sot)
        pad = int(self._tok.eot)
        ordered = sorted(runs, key=len)
        per_token: dict[tuple[int, ...], np.ndarray] = {}
        # in chunks, each evaluated before the next: the vocabulary-wide
        # logits of every span at once took 2.3 GB at 650 spans (an 8-song
        # setlist's openings riding along), against ~1 GB in chunks
        for c in range(0, len(ordered), SCORE_CHUNK):
            chunk = ordered[c : c + SCORE_CHUNK]
            width = max(len(r) for r in chunk)
            ids = [self._sot + list(r) + [pad] * (width - len(r)) for r in chunk]
            x = mx.array(np.asarray(ids, np.int32))
            h = dec.token_embedding(x) + dec.positional_embedding[: x.shape[1]]
            for blk, kv in zip(dec.blocks, cross, strict=True):
                h, _, _ = blk(h, xa, mask=dec._mask, kv_cache=(None, kv))
            # only the real positions that predict a run's tokens
            seq = n0 + width
            rows = [b * seq + n0 - 1 + k for b, r in enumerate(chunk) for k in range(len(r))]
            flat = h.reshape(-1, h.shape[-1])[mx.array(np.asarray(rows, np.int32))]
            lg = dec.token_embedding.as_linear(dec.ln(flat)).astype(mx.float32)
            target = mx.array(np.asarray([tok for r in chunk for tok in r], np.int32))
            hit = mx.take_along_axis(lg, target[:, None], axis=-1)[:, 0]
            lp = hit - mx.logsumexp(lg, axis=-1)
            mx.eval(lp)
            lp_np = np.array(lp)
            at = 0
            for r in chunk:
                per_token[r] = lp_np[at : at + len(r)]
                at += len(r)
        return xa, cross, per_token

    def word_starts(self, audio_16k: np.ndarray, words: list[str]) -> list[float] | None:
        """Each word's start (seconds into the audio), under the GPU lock."""
        from auto_presenter.asr.mlx_backend import GPU_LOCK

        with GPU_LOCK:
            return self._word_starts(audio_16k, words)

    def _word_starts(self, audio_16k: np.ndarray, words: list[str]) -> list[float] | None:
        """Each word's start (seconds into the audio): the words forced onto the
        audio with the same DTW timing `_place` uses, for every word. Lines up
        to ~30 s; the encoder runs at this audio's length (a sibling scorer
        per length, sharing the model)."""
        import mlx.core as mx

        if not words or len(audio_16k) < 16000:
            return None
        ctx = min(1500, int(np.ceil(len(audio_16k) / 16000)) * 50)
        sib = (
            self
            if ctx == self.audio_ctx
            else self._siblings.setdefault(ctx, MLXSpanScorer(self.repo, audio_ctx=ctx))
        )
        model = sib._load()
        # after the model, whose loading puts the lock round `dtw`
        from mlx_whisper.timing import dtw, median_filter

        xa = sib._encode(audio_16k)
        per = [sib._tok.encode(" " + w) for w in words]
        toks = [t for p in per for t in p]
        first = np.cumsum([0] + [len(p) for p in per])[:-1]
        x = mx.array(np.asarray([sib._sot + toks + [sib._tok.eot]], np.int32))
        _, _, cross_qk = model.decoder(x, xa)
        heads = np.array(model.alignment_heads)
        w = mx.stack([cross_qk[int(layer)][0, int(head)] for layer, head in heads])
        w = mx.softmax(w.astype(mx.float32), axis=-1, precise=True)
        w = w[:, :, : round(len(audio_16k) / 16000 * 50)]
        mean = mx.mean(w, axis=-2, keepdims=True)
        std = mx.var(w, axis=-2, keepdims=True, ddof=0).sqrt()
        w = median_filter(np.array((w - mean) / std), 7)
        n0 = len(sib._sot)
        matrix = w.mean(axis=0)[n0 - 1 : n0 + len(toks)]
        text_idx, time_idx = dtw(-matrix)
        jumps = np.pad(np.diff(text_idx), (1, 0), constant_values=1).astype(bool)
        jt = time_idx[jumps] * 0.02
        if len(jt) < len(toks):
            return None
        return [float(jt[int(i)]) for i in first]

    def _place_weights(self, xa, cross, toks: list[int]) -> np.ndarray:
        """The alignment heads' normalised cross-attention for a span, under
        the lock: the decoder's blocks only, reusing `cross` (no keys or
        values rebuilt, no vocabulary-wide logits)."""
        import mlx.core as mx

        model = self._model
        dec = model.decoder
        x = mx.array(np.asarray([self._sot + toks + [self._tok.eot]], np.int32))
        h = dec.token_embedding(x) + dec.positional_embedding[: x.shape[1]]
        cross_qk = []
        for blk, kv in zip(dec.blocks, cross, strict=True):
            h, _, qk = blk(h, xa, mask=dec._mask, kv_cache=(None, kv))
            cross_qk.append(qk)
        heads = np.array(model.alignment_heads)
        w = mx.stack([cross_qk[int(layer)][0, int(head)] for layer, head in heads])
        w = mx.softmax(w.astype(mx.float32), axis=-1, precise=True)
        mean = mx.mean(w, axis=-2, keepdims=True)
        std = mx.var(w, axis=-2, keepdims=True, ddof=0).sqrt()
        return np.array((w - mean) / std)

    def _place_from(
        self, weights: np.ndarray, toks: list[int], span: str, medfilt_width: int = 7
    ) -> float:
        """Start of the span's last word in the window, seconds (Whisper's DTW
        timing), from `_place_weights`: CPU only, outside the lock."""
        from mlx_whisper.timing import dtw, median_filter

        w = median_filter(weights, medfilt_width)
        n0 = len(self._sot)
        matrix = w.mean(axis=0)[n0 - 1 : n0 + len(toks)]
        text_idx, time_idx = dtw(-matrix)
        jumps = np.pad(np.diff(text_idx), (1, 0), constant_values=1).astype(bool)
        jump_times = time_idx[jumps] * 0.02
        last = self._tok.encode(" " + span.split()[-1])
        i_last = max(0, len(toks) - len(last))
        return float(jump_times[min(i_last, len(jump_times) - 1)])
