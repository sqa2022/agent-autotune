"""Replay the same steps through the optional standard-library Python example."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "examples"))
from retry_guard import RetryGuard, RetryTrace

trace = RetryTrace("task/1", "local")
trace.record("fail", 3, 'File "private.py", line 1\r\nTypeError')
trace.record("fail", 4, 'File "new.py", line 52\nTypeError')
trace.record("pass", 5)
assert trace.row()["steps"] == [
    {"event": "fail", "tokens": 3},
    {"event": "fail", "tokens": 4, "same": True},
    {"event": "pass", "tokens": 5},
]
assert "private" not in json.dumps(trace.row())
with open("examples/retries/mbpp.jsonl", encoding="utf-8") as stream:
    rows = [json.loads(line) for line in stream]
results = []
for profile in json.load(sys.stdin):
    skipped = saved = 0
    missed = []
    for row in rows:
        model, steps = row["model"], row["steps"]
        guard = RetryGuard(profile, model)
        for i, step in enumerate(steps, 1):
            if guard.observe(step["event"], same=step.get("same")) != "stop":
                continue
            skipped += len(steps) - i
            saved += sum(s["tokens"] for s in steps[i:])
            if row["passed"]:
                missed.append(dict(model=model, id=row["id"], stoppedAfter=i, solvedOn=len(steps)))
            break
    results.append(dict(skipped=skipped, saved=saved, missed=missed))
json.dump(results, sys.stdout)
