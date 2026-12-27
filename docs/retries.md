# What did the last retry buy?

[Open the replay](https://sqa2022.github.io/agent-autotune/) and set the limit to four attempts. On `Mbpp/407`, Llama 3.1 8B failed an assertion and then hit three type errors. The fifth call used 1,415 tokens and passed. A four-attempt cap would have given up one call too soon.

Now switch to Gemini 2.5 Pro. It spent 99,229 tokens on 20 fifth attempts. None of them passed.

## Read a log

Use Node.js 22.14 or later. The [offline HTML](https://github.com/sqa2022/agent-autotune/releases/download/v0.3.0/retries.html) also opens local JSONL files.

```sh
npm install -g https://github.com/sqa2022/agent-autotune/releases/download/v0.3.0/agent-autotune-0.3.0.tgz
agent-autotune retries --limit 4
agent-autotune retries --limit 4 --model Gemini-2.5-Pro
agent-autotune retries runs.jsonl --limit 3 --json
```

The first two examples use the bundled MBPP test set. Replace `runs.jsonl` with a file you recorded. Without a limit, the single-file command drops the last level of attempts, keeping at least one call. Read `evaluation.missed` for each lost task, model, stopping point and eventual pass.

## Record a run

Write one JSON object per line when a task finishes. Include successes on the first try, late successes and runs that never passed. Keep the same test and stopping conditions throughout a log.

```json
{"id":"fix-41","model":"local","steps":[{"event":"pass","tokens":289}]}
{"id":"fix-42","model":"local","steps":[{"event":"assertion","tokens":180},{"event":"assertion","tokens":370,"same":true},{"event":"pass","tokens":468}]}
{"id":"fix-43","model":"local","steps":[{"event":"syntax","tokens":320},{"event":"timeout","tokens":485}]}
```

- Use a unique `id` and `model` pair per file. Both names start with a letter or digit and can include `@_.+/:=-`. The limit is 160 ASCII characters.
- Each task has 1–64 steps. Count the first call as attempt 1. Use the provider’s **total tokens for that call**, including its input. Use a positive integer. The CLI accepts up to 64 MiB per file and one million steps. The browser accepts 16 MiB.
- `event` describes the check the agent can see after a call. `pass` ends the run. Use a short lowercase failure type, or just `fail` for a binary check. Exclude interrupted API requests and incomplete runs.
- `same: true` means this feedback matched the previous nonempty feedback after normalization. The recorders compare errors in memory, replacing CRLF with LF and masking Python traceback paths and line numbers. They write only the equality bit. Omit this field if you have no feedback. The parser can also compare a string in `error` in place of `same`.

### Python

Save [retry_guard.py](https://github.com/sqa2022/agent-autotune/releases/download/v0.3.0/retry_guard.py) next to your script. It uses the standard library.

```python
import json
from retry_guard import RetryTrace

trace = RetryTrace("fix-42", "local")
trace.record("assertion", 180, "Expected 3 items")
trace.record("assertion", 370, "Expected 3 items")
trace.record("pass", 468)
with open("runs.jsonl", "a", encoding="utf-8") as log:
    print(json.dumps(trace.row()), file=log)
```

### JavaScript

Install the package in your project for the JavaScript API and TypeScript declarations.

```sh
npm install https://github.com/sqa2022/agent-autotune/releases/download/v0.3.0/agent-autotune-0.3.0.tgz
```

```js
import { appendFileSync } from 'node:fs'
import { createRetryTrace } from 'agent-autotune/retry'

const trace = createRetryTrace('fix-42', 'local')
trace.record({ event: 'assertion', tokens: 180, error: 'Expected 3 items' })
trace.record({ event: 'assertion', tokens: 370, error: 'Expected 3 items' })
trace.record({ event: 'pass', tokens: 468 })
appendFileSync('runs.jsonl', JSON.stringify(trace) + '\n')
```

## Learn a rule

Split by task ID. Put older tasks in `train.jsonl` and different tasks in `test.jsonl`. Use the same model names in both. Give related variants of a problem to the same split.

```sh
agent-autotune retries --train train.jsonl --test test.jsonl --retain 95 --out policy.json
```

A **late pass**, called a rescue in the CLI, is a run that passed after at least one failed attempt. With `--retain 95`, the search must keep at least 95% of training rescues. It compares attempt limits, streaks of repeated feedback, streaks of the same error type and combinations with limits. It chooses the largest token saving. Ties favor fewer lost passes, then a fixed limit.

The command tests that rule separately on each model. Each model must have at least one rescue, retain the requested fraction and save some tokens. `--out` creates a new policy only on success. The file includes the rule, allowed models, target and both input digests. An existing file stays intact.

| Exit | Meaning |
| ---: | --- |
| 0 | Analysis finished. With `--check` or `--out`, all models passed. |
| 1 | Input or file error. |
| 2 | The rule failed a model check with `--check` or `--out`. |

## Use the policy

Start a new guard per task. Pass the outcome after each test. Keep your existing maximum attempts and deadline. The guard can end the loop earlier. A `stop` means the current attempt failed. Only `pass` means the task succeeded.

```python
import json
from pathlib import Path
from retry_guard import RetryGuard

policy = json.loads(Path("policy.json").read_text(encoding="utf-8"))
guard = RetryGuard(policy, "local")
for attempt in range(5):
    result = run_and_test(attempt)
    action = guard.observe(result.event, result.error)
    if action != "retry":
        break
```

```js
import { readFileSync } from 'node:fs'
import { createRetryGuard } from 'agent-autotune/retry'

const policy = JSON.parse(readFileSync('policy.json', 'utf8'))
const decide = createRetryGuard(policy, 'local')
for (let attempt = 0; attempt < 5; attempt++) {
  const { event, error } = await runAndTest(attempt)
  if (decide({ event, error }) !== 'retry') break
}
```

`run_and_test` and `runAndTest` stand for the call and check in your harness. Use the same event names and feedback format you recorded. If the rule uses repeated feedback, pass the error string or its equality bit on each failure. To measure the effect before turning on early stops, record the first stop decision and finish the original loop.

## Check a change in CI

After checking out the repository and producing both logs, add this step.

```yaml
- uses: sqa2022/agent-autotune@v0.3.0
  with:
    mode: retries
    before: logs/train.jsonl
    run: logs/test.jsonl
    retain: '95'
```

## What happened on MBPP

We used [Johin Johny Arimbur’s iterative code repair logs](https://github.com/Johin2/iterative-code-repair/tree/d290a6b78389cec4f45ef3d557d41d44a3494dd9/results) under the [MIT license](../examples/retries/LICENSE). Each model ran on 164 HumanEval tasks and 257 MBPP Sanitized tasks. All 2,947 traces had complete usage records. The seven models share tasks, so nine lost runs can involve fewer than nine different problems.

We [fixed four choices on HumanEval](https://github.com/sqa2022/agent-autotune/blob/094513b8240b5ba4c9dc5738af1fd8bb08f36512/docs/retry-protocol.md) before replaying individual MBPP traces. The 90% target was primary. The other three show how a stricter target changes the rule.

| Target | Selected rule | Late passes kept | Calls skipped | Tokens saved | Of retries | Of all tokens |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 90% | Three identical errors in a row | 364/387 | 365 | 480,042 | 25.76% | 15.64% |
| 95% | Four attempts | 378/387 | 234 | 384,052 | 20.61% | 12.51% |
| 98% | Two identical errors from attempt four | 381/387 | 192 | 273,510 | 14.68% | 8.91% |
| 100% | Original loop | 387/387 | 0 | 0 | 0.00% | 0.00% |

The primary rule kept 94.06% of late passes and cleared the pooled 20% retry token target. Llama 4 Scout kept only 39 of 46 (84.78%). The per-model check blocked that rule. The 95% rule matched a simple cap of four and passed on every model. The 98% rule fell short on four models. Keeping all calls saved nothing.

### Fixed limits on the same test runs

| Attempts | Passes | Lost | Calls skipped | Tokens saved | Of retries | Of all tokens |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1,187 | 387 | 1,450 | 1,863,241 | 100.00% | 60.70% |
| 2 | 1,465 | 109 | 838 | 1,213,720 | 65.14% | 39.54% |
| 3 | 1,529 | 45 | 504 | 776,694 | 41.69% | 25.30% |
| 4 | 1,565 | 9 | 234 | 384,052 | 20.61% | 12.51% |
| 5 | 1,574 | 0 | 0 | 0 | 0.00% | 0.00% |

Across 1,799 test runs, the original loop used 3,069,642 tokens. The 1,450 calls after the first attempt used 1,863,241 of them. Replay sums only the calls after the stopping point. The test set pass rate falls by 0.50 percentage points at four attempts.

### Which passes did four attempts lose?

| Model | Late passes kept | Tokens saved | Of all tokens | Lost MBPP IDs |
| --- | ---: | ---: | ---: | --- |
| Llama-3.1-8B | 39/41 | 71,765 | 28.32% | 407, 437 |
| Llama-3.3-70B | 57/59 | 26,438 | 18.48% | 126, 461 |
| Llama-4-Maverick-17B | 51/53 | 20,560 | 17.38% | 164, 461 |
| Llama-4-Scout-17B | 45/46 | 53,564 | 22.28% | 431 |
| Qwen3-32B | 44/45 | 32,780 | 20.87% | 415 |
| Gemini-2.5-Flash | 76/77 | 79,716 | 8.85% | 235 |
| Gemini-2.5-Pro | 66/66 | 99,229 | 7.90% | — |

The two models that missed problem 461 both needed the fifth try. [Step through all nine passes](https://sqa2022.github.io/agent-autotune/#limit=4).

### Reproduce the results

Run these from the repository root. Only the last command downloads the original files. It checks the [pinned Git objects](../examples/retries/source.json) and compares both normalized JSONL files byte for byte.

```sh
node bin/agent-autotune.js retries --retain 90 --json
node bin/agent-autotune.js retries --retain 95 --check
node bin/agent-autotune.js retries --retain 98
node bin/agent-autotune.js retries --retain 100
node scripts/rebuild-retries.js --fetch
```

For a local checkout of the original data, use `--project PATH` instead of `--fetch`. The [protocol](retry-protocol.md) describes the search space, tie breaking and feedback normalization.
