"""Record attempts and apply an Agent Autotune policy in a Python repair loop."""

# Copyright (c) 2026 sqa2022 · MIT + NO CLAUDE (MITNC-1.0)
# https://github.com/sqa2022/agent-autotune/blob/main/LICENSE

import re


def signature(message):
    if not isinstance(message, str):
        raise ValueError("Feedback must be a string")
    return re.sub(r'File "[^"\n]*", line [0-9]+', "File", message.replace("\r\n", "\n")).strip()


def _valid_name(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9@_.+/:=-]{0,159}", value)


def _observe(event, error, same, count, previous):
    if not re.fullmatch(r"[a-z][a-z0-9_.-]{0,63}", event) or event == "api_error":
        raise ValueError("Invalid public outcome")
    if same is not None and (
        type(same) is not bool or error is not None or (same and (not count or event == "pass"))
    ):
        raise ValueError("Invalid repeated feedback signal")
    current = "" if error is None else signature(error)
    repeated = same if same is not None else bool(current and current == previous)
    return current, event != "pass" and repeated


class RetryTrace:
    """Record one task. Only row() belongs in the log."""

    def __init__(self, task_id, model):
        if not _valid_name(task_id) or not _valid_name(model):
            raise ValueError("Expected a task ID and model name")
        self.task_id, self.model = task_id, model
        self._steps = []
        self._previous = None

    def record(self, event, tokens, error=None, *, same=None):
        if len(self._steps) >= 64 or (self._steps and self._steps[-1]["event"] == "pass"):
            raise ValueError("Start a new trace for each task")
        if type(tokens) is not int or not 1 <= tokens < 2**53:
            raise ValueError("Expected a positive total token count")
        current, repeated = _observe(event, error, same, len(self._steps), self._previous)
        step = {"event": event, "tokens": tokens}
        if repeated:
            step["same"] = True
        self._steps.append(step)
        self._previous = None if event == "pass" else current

    def row(self):
        if not self._steps:
            raise ValueError("An empty trace has no outcome")
        return {"id": self.task_id, "model": self.model, "steps": [s.copy() for s in self._steps]}


class RetryGuard:
    """Use a new guard per task. The caller keeps the original deadline and limit."""

    def __init__(self, profile, model):
        if (
            not _valid_name(model)
            or profile.get("schema") != "agent-autotune/retry-1"
            or not isinstance(profile.get("models"), list)
            or model not in profile["models"]
        ):
            raise ValueError("No verified retry profile for this model")
        rule = profile["rule"]
        self.cap, self.signal = rule["cap"], rule["signal"]
        self.streak, self.start = rule["streak"], rule["from"]
        if self.cap is not None and (type(self.cap) is not int or not 1 <= self.cap <= 64):
            raise ValueError("Invalid attempt cap")
        if self.signal == "none":
            if self.streak is not None or self.start is not None:
                raise ValueError("Unexpected repeat threshold")
        elif (
            self.signal not in ("class", "feedback")
            or type(self.streak) is not int
            or type(self.start) is not int
            or not 2 <= self.streak <= self.start < (self.cap or 65)
        ):
            raise ValueError("Invalid repeat threshold")
        self.count = self.category = self.feedback = 0
        self.previous = self.event = None
        self.closed = False

    def observe(self, event, error=None, *, same=None):
        """Supply a public outcome. Return 'retry', 'stop', or 'pass'."""
        if self.closed:
            raise ValueError("Start a new guard for each task")
        current, repeated = _observe(event, error, same, self.count, self.previous)
        self.count += 1
        self.category = self.category + 1 if self.event == event else 1
        self.feedback = self.feedback + 1 if repeated else 1
        self.previous, self.event = current, event
        if event == "pass":
            action = "pass"
        elif self.cap is not None and self.count >= self.cap:
            action = "stop"
        elif (
            self.signal != "none"
            and self.count >= self.start
            and (self.category if self.signal == "class" else self.feedback) >= self.streak
        ):
            action = "stop"
        else:
            return "retry"
        self.previous = None
        self.closed = True
        return action
