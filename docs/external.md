# Score another coding agent

Use `export` and `grade` to test a model or harness that Agent Autotune does not run. Your harness reads a job and returns the final JavaScript file. You decide how it edits the file, when it stops and what it can access. Grading takes place locally.

## Try one real patch

From the repository root, install dependencies with `npm ci --ignore-scripts`. The first command creates a job with the original `camelcase` source. The short script puts a saved Qwen3 repair in the answer file, so the example needs no model.

```sh
node bin/agent-autotune.js export --task camelcase --out job.jsonl
node -e "const fs = require('node:fs'), {id, suite} = JSON.parse(fs.readFileSync('job.jsonl', 'utf8')), source = fs.readFileSync('recordings/direct4/edits/1b51fcd5dce2f3069cf4e61ca1b58fc0781b0a304fefff530d1c7c3f677be893.txt', 'utf8'); fs.writeFileSync('answer.jsonl', JSON.stringify({id, suite, source}), {flag: 'wx'})"
node bin/agent-autotune.js grade answer.jsonl --task camelcase
```

The original tests pass. The command exits 2 because the new file loses accented letters after separators. See [how the extra inputs were generated](stress.md).

## Connect your harness

```sh
agent-autotune export --suite fresh --out jobs.jsonl
```

Each line contains one JSON object. `suite` is a digest of the complete suite. Treat it as an opaque identifier. `id` is unique within the suite. `split` is `validation` by default. Use `--split search` for development. `issue` describes the change. `source` contains the file at `path`, `entry` identifies its export, and `files` maps any read-only supporting modules to source strings. `visible` holds pairs of argument arrays and expected values.

Only give the agent its public job. Keep it in a separate workspace with no access to the original suite, Git history, saved repairs or grading process. Export omits hidden cases, fixes and regression inputs. The upstream code and bundled tasks are public.

In Python, put your inference call in `repair`. The function should return the entire replacement file as a string. In this example the default implementation sends the old source back as a control.

```python
import json

def repair(job):
    return job["source"]

with open("jobs.jsonl", encoding="utf-8") as jobs, open(
    "answers.jsonl", "x", encoding="utf-8"
) as output:
    for line in jobs:
        job = json.loads(line)
        answer = {
            "suite": job["suite"],
            "id": job["id"],
            "source": repair(job),
        }
        print(json.dumps(answer, ensure_ascii=False), file=output)
```

```sh
agent-autotune grade answers.jsonl --suite fresh
agent-autotune grade answers.jsonl --suite fresh --json
```

The unchanged control scores 0/6. The grader expects one answer per job, in any order, with exactly the three fields shown. Omitted answers count as misses. A duplicate ID, unknown ID, mismatched digest or malformed record invalidates the batch. Each source is limited to 64 KiB. Use the same suite, split and task filters for export and grading.

Each call starts in a new QuickJS context. A pass requires a changed file and all public and hidden tests. The bundled validation suites also run [extra checks](stress.md) on passing edits. The JSON field `passed` counts original passes. A row with `status: "regression"` passed the original tests and failed an extra case. For a custom validation suite, supply `--project DIR` to generate probes from the original Git objects. With no probes the report says `Original tests only` and `extra` is null.

## Compare two revisions in CI

```sh
agent-autotune grade candidate.jsonl --suite fresh --against baseline.jsonl
```

A lost repair blocks the comparison even if another task improved. Both files must cover the entire requested split. The candidate must retain every previous pass, pass at least one task and have no flagged regressions. The comparison uses all available checks on each side. Without a baseline, the entire batch must pass. The command exits 0 on success, 2 on a failed check and 1 on invalid input.

```yaml
- uses: sqa2022/agent-autotune@v0.2.0
  with:
    mode: grade
    suite: fresh
    run: candidate.jsonl
    before: baseline.jsonl
```

The Action grades the validation split. It uses the bundled probes for built-in suites and original cases for custom suites. Run `grade --project` directly for additional checks on a custom suite. External scores describe final files. They contain no evidence of timing, tool calls or model identity and cannot authorize `fix`.
