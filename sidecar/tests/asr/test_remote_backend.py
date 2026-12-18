"""The speech-server client: words in, fallback while the server is away."""

import json
import queue
import threading
import time

import numpy as np
import pytest

from auto_presenter.asr import remote_backend as rb
from auto_presenter.asr.remote_backend import RemoteStreamingBackend
from auto_presenter.asr.types import TranscriptEvent, Word
from auto_presenter.audio.types import AudioFrame


class FakeWS:
    """Answers each audio frame with one final word at that frame's time."""

    def __init__(self):
        self.inbox: queue.Queue = queue.Queue()
        self.t = 0.0

    def send(self, item):
        if isinstance(item, bytes):
            n = len(item) // 2 / 16000
            word = ["sung", self.t, self.t + n, 0.9]
            self.t += n
            self.inbox.put(
                json.dumps(
                    {
                        "type": "words",
                        "final": True,
                        "segment_id": 0,
                        "ends_segment": False,
                        "words": [word],
                    }
                )
            )
        elif json.loads(item)["type"] == "start":
            self.t = json.loads(item)["t0"]
            self.phones = json.loads(item).get("phones")
        else:
            self.inbox.put(None)

    def __iter__(self):
        while (m := self.inbox.get()) is not None:
            yield m

    def close(self):
        self.inbox.put(None)


class Local:
    """A windowed engine: one word per pass."""

    def name(self):
        return "local"

    def transcribe(self, frames):
        f = list(frames)[-1]
        return iter(
            [
                TranscriptEvent(
                    words=[Word(text="local", t_start=f.t_start, t_end=f.t_end, confidence=1.0)],
                    is_final=True,
                )
            ]
        )


def frames(n, dt=0.1, sleep=0.01):
    for i in range(n):
        time.sleep(sleep)
        yield AudioFrame(
            samples=np.zeros(int(16000 * dt), np.float32), t_start=i * dt, t_end=(i + 1) * dt
        )


def texts(events):
    return [w.text for e in events for w in e.words]


def test_words_come_back_from_the_server(monkeypatch):
    be = RemoteStreamingBackend("wss://x", lambda: "t")
    monkeypatch.setattr(be, "connect", lambda token: FakeWS())
    out = texts(be.streamer().transcribe(frames(20)))
    assert out.count("sung") >= 15


def test_falls_back_while_the_server_is_away_and_returns(monkeypatch):
    monkeypatch.setattr(rb, "RETRY_S", 0.05)
    up = threading.Event()

    def connect(token):
        if not up.is_set():
            raise ConnectionError("cold")
        return FakeWS()

    be = RemoteStreamingBackend("wss://x", lambda: "t", fallback=Local())
    monkeypatch.setattr(be, "connect", connect)
    monkeypatch.setattr(rb, "MAX_BACKOFF_S", 0.05)
    s = be.streamer()
    seen = []

    def feed():
        for i, f in enumerate(frames(200, dt=0.1, sleep=0.005)):
            if i == 100:
                up.set()
            yield f

    for e in s.transcribe(feed()):
        seen.extend(w.text for w in e.words)
    assert "local" in seen and "sung" in seen
    assert seen.index("local") < len(seen) - seen[::-1].index("sung") - 1
    assert not s.falling_back


def test_phones_reach_the_check(monkeypatch):
    """A "phones" message decodes to float logits and reaches `on_phones`."""
    import base64

    logits = np.arange(12, dtype=np.float32).reshape(3, 4)

    class PhonesWS(FakeWS):
        def send(self, item):
            super().send(item)
            if isinstance(item, bytes):
                self.inbox.put(
                    json.dumps(
                        {
                            "type": "phones",
                            "t_end": self.t,
                            "shape": [3, 4],
                            "ms": 12.5,
                            "logits": base64.b64encode(logits.astype("<f2").tobytes()).decode(),
                        }
                    )
                )

    ws = PhonesWS()
    be = RemoteStreamingBackend("wss://x", lambda: "t")
    monkeypatch.setattr(be, "connect", lambda token: ws)
    got = []
    be.on_phones = lambda t, lg, ms: got.append((t, lg, ms))
    list(be.streamer().transcribe(frames(10)))
    assert ws.phones is True
    assert len(got) >= 5
    _t, lg, ms = got[-1]
    assert lg.dtype == np.float32 and np.array_equal(lg, logits) and ms == 12.5


def test_remote_phones_hand_the_newest_tick_on():
    from auto_presenter.follower.next_line import RemotePhones

    seen = []
    done = threading.Event()

    def on_logits(t, lg):
        seen.append(t)
        if t >= 0.9:
            done.set()

    rp = RemotePhones(on_logits)
    for i in range(10):
        rp.push(i / 10, np.zeros((2, 2), np.float32), ms=5.0)
        time.sleep(0.01)
    assert done.wait(2.0)
    rp.paused = True
    rp.push(5.0, np.zeros((2, 2), np.float32))
    time.sleep(0.1)
    rp.stop()
    assert 5.0 not in seen and seen == sorted(seen) and rp.ms[-1] == 5.0



def test_the_check_runs_here_while_this_computer_stands_in():
    """With the server away, the Mac's own engine listens, and the check must
    read its audio rather than wait for phones that never come; each stand-in
    starts a fresh window, never one spanning the gap."""
    from auto_presenter.follower.next_line import WINDOW_S, PhoneListener, RemotePhones

    seen, windows = [], []
    standing_in = [False]

    def encode(audio):
        windows.append(audio.copy())
        return audio

    local = PhoneListener(encode, lambda f: np.zeros((2, 2), np.float32), lambda t, lg: None)
    rp = RemotePhones(lambda t, lg: seen.append(t), local, lambda: standing_in[0])
    step = np.ones(int(0.25 * 16000), np.float32)
    t = 0.0

    def play(seconds, value):
        nonlocal t
        for _ in range(int(seconds / 0.25)):
            t += 0.25
            rp.feed(step * value, t)
            time.sleep(0.005)

    play(WINDOW_S + 1, 1.0)  # the server is up: nothing runs here
    time.sleep(0.1)
    assert windows == []
    standing_in[0] = True
    play(WINDOW_S + 1, 2.0)  # it's away: the Mac's audio, fresh window
    time.sleep(0.2)
    assert windows and all(np.all(w == 2.0) for w in windows)
    standing_in[0] = False
    play(1.0, 3.0)
    standing_in[0] = True
    n = len(windows)
    play(WINDOW_S + 0.5, 4.0)  # away again: no window spans the gap
    time.sleep(0.2)
    assert len(windows) > n and all(np.all(w == 4.0) for w in windows[n:])
    rp.paused = True
    assert local.paused
    rp.stop()
    assert local._stop.is_set()

# --- real sockets: what a church's network and a failing server do ---------


class Server:
    """A speech server on a real local websocket. `behave(ws, n)` handles the
    n-th connection after "ready"; the default answers like the real one."""

    def __init__(self, behave=None, refuse=False, ready=None):
        from websockets.sync.server import serve

        self.connects = 0
        self.closed = threading.Event()
        self.headers = []
        self.behave = behave or self.answer

        def handler(ws):
            self.connects += 1
            self.headers.append(ws.request.headers.get("Authorization"))
            if refuse:
                ws.close(4402)
                return
            ws.send(json.dumps({"type": "ready", **(ready or {})}))
            try:
                self.behave(ws, self.connects)
            except Exception:
                pass
            finally:
                self.closed.set()

        self._srv = serve(handler, "127.0.0.1", 0)
        self.url = f"ws://127.0.0.1:{self._srv.socket.getsockname()[1]}"
        threading.Thread(target=self._srv.serve_forever, daemon=True).start()

    @staticmethod
    def answer(ws, n):
        t = 0.0
        last_alive = 0.0
        for m in ws:
            if isinstance(m, bytes):
                d = len(m) // 2 / 16000
                if time.monotonic() - last_alive >= 1.0:  # as the real server: once a second
                    last_alive = time.monotonic()
                    ws.send(json.dumps({"type": "alive", "t": t + d}))
                ws.send(json.dumps({"type": "words", "final": True, "segment_id": 0,
                                    "ends_segment": False, "words": [["sung", t, t + d, 0.9]]}))
                t += d
            elif json.loads(m)["type"] == "start":
                t = json.loads(m)["t0"]
            else:
                return

    def stop(self):
        self._srv.shutdown()


@pytest.fixture
def quick(monkeypatch):
    for k, v in {"RETRY_S": 0.3, "SILENT_S": 0.4, "SETTLE_S": 0.1, "MAX_BACKOFF_S": 1.0,
                 "FINISH_S": 0.5, "MAX_LAG_S": 0.5, "BEHIND_FOR_S": 0.3}.items():
        monkeypatch.setattr(rb, k, v)


def run(be, n, dt=0.05):
    s = be.streamer()
    seen = []
    for e in s.transcribe(frames(n, dt=dt, sleep=dt)):
        seen.extend(w.text for w in e.words)
    return seen, s


def test_a_real_server_answers_with_the_token_in_a_header(quick):
    srv = Server()
    be = RemoteStreamingBackend(srv.url, lambda: "tok")
    seen, _ = run(be, 20)
    assert seen.count("sung") >= 15
    assert srv.headers == ["Bearer tok"]
    srv.stop()


def test_a_server_that_goes_quiet_is_dropped_and_the_computer_listens(quick):
    def quiet(ws, n):
        for _m in ws:
            pass  # reads the audio, never answers

    srv = Server(quiet)
    be = RemoteStreamingBackend(srv.url, lambda: "tok", fallback=Local())
    seen, s = run(be, 40)
    assert "local" in seen
    assert srv.connects <= 3  # backed off, not a reconnect a frame
    srv.stop()


def test_accept_then_drop_backs_off_and_falls_back(quick):
    def drop(ws, n):
        time.sleep(0.05)

    srv = Server(drop)
    be = RemoteStreamingBackend(srv.url, lambda: "tok", fallback=Local())
    seen, _ = run(be, 60)  # 3 s
    assert "local" in seen
    assert srv.connects <= 6, srv.connects  # backing off (without: 37 in 8 s)
    srv.stop()


def test_a_refused_token_isnt_tried_again(quick):
    srv = Server(refuse=True)
    be = RemoteStreamingBackend(srv.url, lambda: "tok", fallback=Local())
    seen, _ = run(be, 60)
    assert "local" in seen and srv.connects == 1
    assert be.refused_token == "tok"
    srv.stop()


def test_falling_behind_drops_the_stream(quick):
    def behind(ws, n):
        for m in ws:
            if isinstance(m, bytes):
                ws.send(json.dumps({"type": "alive", "t": 0.0}))  # received nothing yet

    srv = Server(behind)
    be = RemoteStreamingBackend(srv.url, lambda: "tok", fallback=Local())
    seen, _ = run(be, 40)
    assert "local" in seen
    srv.stop()


def test_stopping_mid_service_closes_the_stream(quick):
    srv = Server()
    be = RemoteStreamingBackend(srv.url, lambda: "tok")
    gen = be.streamer().transcribe(frames(1000, dt=0.05, sleep=0.05))
    for _ in range(5):
        next(gen)
    gen.close()  # the session's Stop
    assert srv.closed.wait(2.0)
    srv.stop()


def test_a_stalled_send_never_holds_up_the_session(monkeypatch, quick):
    """A link that stops draining blocks the socket's send: the session goes
    on (the computer listens) and ends on time."""
    release = threading.Event()

    class Stalled(FakeWS):
        def send(self, item):
            if isinstance(item, bytes):
                release.wait()  # as sendall on a full buffer
                raise OSError("shut")
            super().send(item)

        def close_socket(self):
            release.set()

    be = RemoteStreamingBackend("wss://x", lambda: "t", fallback=Local())
    monkeypatch.setattr(be, "connect", lambda token: Stalled())
    t = time.monotonic()
    seen, _ = run(be, 40)
    assert "local" in seen
    assert time.monotonic() - t < 40 * 0.05 + 3.0  # never the stalled socket's wait


def test_audio_held_while_connecting_isnt_mistaken_for_falling_behind(quick, monkeypatch):
    """A slow connect (a cold GPU) sends the held audio at once; the server's
    first "alive" reads it behind. That's not a slow link."""
    monkeypatch.setattr(rb, "MAX_LAG_S", 3.0)
    monkeypatch.setattr(rb, "BEHIND_FOR_S", 2.0)
    real = RemoteStreamingBackend.connect

    def slow(self, token):
        time.sleep(3.5)
        return real(self, token)

    srv = Server()
    be = RemoteStreamingBackend(srv.url, lambda: "tok")
    monkeypatch.setattr(RemoteStreamingBackend, "connect", slow)
    seen, _ = run(be, 140)  # 7 s
    assert srv.connects == 1, srv.connects
    assert seen.count("sung") >= 90
    srv.stop()


def test_a_server_whose_engine_stalls_is_dropped(quick, monkeypatch):
    """Receiving isn't listening: "alive" says how far the engine has got."""
    monkeypatch.setattr(rb, "MAX_ENGINE_LAG_S", 0.5)

    def stuck(ws, n):
        t = 0.0
        for m in ws:
            if isinstance(m, bytes):
                t += len(m) // 2 / 16000
                ws.send(json.dumps({"type": "alive", "t": t, "done": 0.0}))

    srv = Server(stuck)
    be = RemoteStreamingBackend(srv.url, lambda: "tok", fallback=Local())
    seen, _ = run(be, 40)
    assert "local" in seen
    srv.stop()


def test_dropped_frames_are_sent_as_silence():
    sent = []

    class Rec(FakeWS):
        def send(self, item):
            if isinstance(item, bytes):
                sent.append(len(item) // 2)
            super().send(item)

    be = RemoteStreamingBackend("wss://x", lambda: "t")
    be.connect = lambda token: Rec()
    s = rb._Stream(be, queue.Queue(), "t")
    assert s.connected.wait(1.0)
    f = lambda a, b: AudioFrame(samples=np.zeros(int(16000 * (b - a)), np.float32), t_start=a, t_end=b)  # noqa: E731
    s.send(f(0.0, 0.1))
    s.send(f(0.3, 0.4))  # 0.2 s dropped on the way
    time.sleep(0.2)
    assert sent == [1600, 3200, 1600]


def test_a_streaming_engine_stands_in_too(quick):
    """On Apple silicon the computer's own engine streams its own words
    (Qwen): it stands in the same way while the server is away."""

    class Streaming:
        def name(self):
            return "qwen"

        def streamer(self, emission_observer=None, **_):
            class S:
                def transcribe(self, frames):
                    for f in frames:
                        ev = TranscriptEvent(
                            words=[Word(text="mac", t_start=f.t_start, t_end=f.t_end, confidence=1.0)],
                            is_final=True,
                        )
                        emission_observer(ev, f.t_end)
                        yield ev

            return S()

    be = RemoteStreamingBackend("ws://127.0.0.1:9", lambda: "tok", fallback=Streaming())
    seen, _ = run(be, 40)
    assert "mac" in seen


def test_the_stand_in_hears_what_the_server_never_answered(quick):
    """A server that never joins leaves the opening line unheard unless the
    computer's own engine gets the audio from the start when it takes over
    (without it, the first slide waited 22-89 s in real time)."""
    heard = []

    class Streaming:
        def name(self):
            return "qwen"

        def streamer(self, **_):
            class S:
                def transcribe(self, frames):
                    for f in frames:
                        heard.append(f.t_start)
                        yield from ()

            return S()

    be = RemoteStreamingBackend("ws://127.0.0.1:9", lambda: "tok", fallback=Streaming())
    run(be, 30)
    assert heard and heard[0] == 0.0 and heard == sorted(heard)
    assert len(heard) == len(set(heard)) == 30


def scoring_server(answer=True, delay=0.0):
    """Answers like the real server (after `delay` s), and scores a span by its length."""
    requests = []

    def behave(ws, n):
        t = 0.0
        for m in ws:
            if isinstance(m, bytes):
                d = len(m) // 2 / 16000
                ws.send(json.dumps({"type": "alive", "t": t + d}))
                ws.send(json.dumps({"type": "words", "final": True, "segment_id": 0,
                                    "ends_segment": False, "words": [["sung", t, t + d, 0.9]]}))
                t += d
                continue
            msg = json.loads(m)
            if msg["type"] == "start":
                t = msg["t0"]
            elif msg["type"] == "score":
                requests.append((msg, t))
                if answer:
                    known = [s for r, _ in requests for s in r["add"]]
                    scores = [float(len(known[i])) for i in msg["spans"]]
                    reply = json.dumps({"type": "scores", "id": msg["id"], "t_end": msg.get("t_end"),
                                        "scores": scores, "best": 0, "place_s": 2.5, "ms": 40.0})
                    if delay:
                        threading.Timer(delay, ws.send, (reply,)).start()
                    else:
                        ws.send(reply)
            else:
                return

    return Server(behave, ready={"scores": True}), requests


def test_the_follower_scores_on_the_server_off_the_audio_loop(quick):
    srv, requests = scoring_server()
    be = RemoteStreamingBackend(srv.url, lambda: "tok")
    be.offload_side_pass = True
    scorer = be.span_scorer()
    got, threads = [], []

    def side(frames_, t_end):
        threads.append(threading.current_thread().name)
        got.append((t_end, scorer.score(None, ["come thou", "fount of every"], 1, t_end=t_end)))

    s = be.streamer(side_pass=side, side_pass_seconds=0.5)
    words = [w.text for e in s.transcribe(frames(60, dt=0.05, sleep=0.05)) for w in e.words]
    srv.stop()
    assert words.count("sung") >= 40, "transcription carried on"
    assert set(threads) == {"side-pass"}
    answered = [(t, r) for t, r in got if r is not None]
    assert len(answered) >= 3
    t_end, r = answered[-1]
    assert list(r.scores) == [9.0, 14.0] and r.best == 0 and r.place_s == 2.5
    # each span's text goes once per stream, then by index
    sent = [x for m, _ in requests for x in m["add"]]
    assert sent == ["come thou", "fount of every"]
    # asked after the window's audio, so the server has it
    assert all(m["t_end"] <= server_t + 1e-6 for m, server_t in requests)


def test_no_scorer_on_the_server_or_no_answer_skips_the_pass(quick, monkeypatch):
    monkeypatch.setattr(rb, "SCORE_TIMEOUT_S", 0.2)
    srv = Server()  # an older server: its ready doesn't offer scores
    be = RemoteStreamingBackend(srv.url, lambda: "tok")
    be.offload_side_pass = True
    scorer = be.span_scorer()
    results = []
    s = be.streamer(side_pass=lambda f, t: results.append(scorer.score(None, ["a"], t_end=t)),
                    side_pass_seconds=0.3)
    list(s.transcribe(frames(30, dt=0.05, sleep=0.05)))
    srv.stop()
    assert results and all(r is None for r in results)

    srv, requests = scoring_server(answer=False)
    be = RemoteStreamingBackend(srv.url, lambda: "tok")
    be.offload_side_pass = True
    scorer = be.span_scorer()
    results = []
    s = be.streamer(side_pass=lambda f, t: results.append(scorer.score(None, ["a"], t_end=t)),
                    side_pass_seconds=0.3)
    words = [w.text for e in s.transcribe(frames(40, dt=0.05, sleep=0.05)) for w in e.words]
    srv.stop()
    assert requests and results and all(r is None for r in results)
    assert len(requests) == 1, "the server may still be scoring: nothing more is sent"
    assert words.count("sung") >= 30, "a slow answer never holds up the words"


def test_a_late_answer_frees_the_next_request(quick, monkeypatch):
    monkeypatch.setattr(rb, "SCORE_TIMEOUT_S", 0.15)
    srv, requests = scoring_server(delay=0.4)
    be = RemoteStreamingBackend(srv.url, lambda: "tok")
    be.offload_side_pass = True
    scorer = be.span_scorer()
    results = []
    s = be.streamer(side_pass=lambda f, t: results.append(scorer.score(None, ["a"], t_end=t)),
                    side_pass_seconds=0.2)
    list(s.transcribe(frames(60, dt=0.05, sleep=0.05)))
    srv.stop()
    assert len(requests) >= 2, "a late answer frees the stream for the next"
    assert len(requests) < len(results), "never two at once on the server"
    assert scorer.skips["still scoring"] > 0


def test_audio_of_its_own_goes_with_the_request(quick):
    import base64

    srv, requests = scoring_server()
    be = RemoteStreamingBackend(srv.url, lambda: "tok")
    scorer = be.span_scorer()
    out = []

    def side(frames_, t_end):
        if not out:  # None until the stream is up, as the openings' warm-up retries
            if (r := scorer.score(np.full(16000, 0.5, np.float32), ["holy"])) is not None:
                out.append(r)

    list(be.streamer(side_pass=side, side_pass_seconds=0.5).transcribe(
        frames(30, dt=0.05, sleep=0.05)))
    srv.stop()
    assert out and list(out[0].scores) == [4.0]
    pcm = np.frombuffer(base64.b64decode(requests[0][0]["audio"]), "<i2")
    assert len(pcm) == 16000 and abs(int(pcm[0]) - 16383) <= 1
