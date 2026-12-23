"""Does practice listening open the next song when it's sung? Joins the
starts of several one-song recordings into a set, plays it in real time to a
listener on this Mac, and times each song change from the next song's first
sung line.

    cd sidecar && uv run --no-sync python ../research/eval/run_practice_set.py \\
        [--seconds 35] [--gap 3] [--out dir] <recording dir>...

Prints, for each change, how long after that first line the listener opened
the song, and any song it opened that wasn't being sung. Run one at a time:
two engines on one Mac slow each other. `--out` keeps every message and the
follower's trace.
"""

import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from run_practice_eval import child, load_recording, on_this_mac, pcm_of

RATE = 32000  # bytes a second


def first_line(rec) -> float:
    """When the first verse starts. The public recordings' marks open with a
    few false ones over the introduction, so it's the last start of the first
    slide in the first 25 s, else the first mark after that."""
    first = next(i for i, s in enumerate(rec.setlist_content[0].slides) if s)
    starts = [g.t_seconds for g in rec.ground_truth if g.slide_idx == first and g.t_seconds < 25]
    return starts[-1] if starts else next(g.t_seconds for g in rec.ground_truth if g.slide_idx == first)


class Set:
    """The songs as one recording, with only what `on_this_mac` reads."""

    def __init__(self, recs) -> None:
        self.setlist_content = [r.setlist_content[0] for r in recs]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("recordings", nargs="*", type=Path)
    ap.add_argument("--seconds", type=float, default=35.0, help="of singing, each song")
    ap.add_argument("--gap", type=float, default=3.0, help="silence between songs")
    ap.add_argument("--out", type=Path)
    ap.add_argument("--child", action="store_true")
    a = ap.parse_args()
    if a.child:
        return child()
    recs = [load_recording(d) for d in a.recordings]
    pcm, sung = b"", []
    for d, rec in zip(a.recordings, recs, strict=True):
        start = first_line(rec)
        lead = min(2.0, start)
        at = int((start - lead) * RATE) // 2 * 2
        sung.append(len(pcm) / RATE + lead)
        pcm += pcm_of(d / "audio.wav")[at : at + int((lead + a.seconds) * RATE) // 2 * 2] + bytes(int(a.gap * RATE) // 2 * 2)
    if a.out:
        a.out.mkdir(parents=True, exist_ok=True)
        os.environ["AUTO_PRESENTER_FOLLOWER_TRACE"] = str(a.out / "trace.jsonl")
    ready, got = on_this_mac(Set(recs), pcm, 1e9)
    if a.out:
        (a.out / "messages.json").write_text(json.dumps({"sung": sung, "got": got}))
    print(f"ready in {ready:.1f} s")
    opened, moves = 0, []
    for t, m in got:
        if m["type"] in ("track", "at") and m["item"] != opened:
            opened = m["item"]
            moves.append((t, opened))
    late = []
    for i, t0 in enumerate(sung):
        title = recs[i].setlist_content[0].title
        end = sung[i + 1] if i + 1 < len(sung) else 1e9
        here = [(t, m) for t, m in moves if t0 <= t < end]
        if i:
            hit = next((t - t0 for t, m in here if m == i), None)
            late.append(hit)
            print(f"  {title[:34]:36}" + ("never opened" if hit is None else f"{hit:5.1f} s"))
        for t, m in here:
            if m != i:
                print(f"  {'':36}wrongly opened song {m} at {t - t0:.1f} s")
    print(f"{sum(x is not None for x in late)} of {len(late)} opened")
    hops, place = 0, (0, 0)
    for _t, m in got:
        if m["type"] == "at":
            hops += m["item"] == place[0] and m["slide"] not in (place[1], place[1] + 1)
            place = (m["item"], m["slide"])
    print(f"{hops} hops to another part of the song open")


if __name__ == "__main__":
    main()
