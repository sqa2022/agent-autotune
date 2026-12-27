# Agent Autotune

Find out when your coding agent should stop retrying. Replay a log, change the attempt limit and inspect every fix you’d lose.

**[Try it in your browser →](https://sqa2022.github.io/agent-autotune/)** · [Use your own logs](docs/retries.md#record-a-run) · [Download the offline demo](https://github.com/sqa2022/agent-autotune/releases/download/v0.3.0/retries.html)

On 1,799 [MBPP runs across seven models](docs/retries.md#what-happened-on-mbpp), the fourth attempt cost 392,642 tokens and recovered **36 passes**. The fifth cost almost as much and recovered **9**.

[![Retry explorer with a four-attempt limit. Skipping the fifth attempt saves 384,052 tokens and costs nine passes.](docs/retries.png)](https://sqa2022.github.io/agent-autotune/)

## Try a different limit

Change `4` to `3`. The number of lost passes jumps from 9 to 45. The CLI runs the same calculation as the browser. You need Node.js 22.14 or newer. The sample runs offline after download.

```sh
npx --yes https://github.com/sqa2022/agent-autotune/releases/download/v0.3.0/agent-autotune-0.3.0.tgz retries --limit 4
```

## Pick a rule for your agent

```sh
npm install -g https://github.com/sqa2022/agent-autotune/releases/download/v0.3.0/agent-autotune-0.3.0.tgz
agent-autotune retries --retain 95
```

A **late pass** is a task that succeeded after the first attempt failed. Give Autotune a target for how many late passes to keep. It tries fixed limits, repeated errors and combinations of both on one set of tasks. It checks the winning rule on a second set, model by model.

| Target on HumanEval | Rule chosen on HumanEval | Late passes kept on MBPP | Retry tokens saved | Result |
| --- | --- | ---: | ---: | --- |
| 90% | Stop after three identical errors | 364/387 | 25.76% | Hold for Llama 4 Scout |
| 95% | Stop after four attempts | 378/387 | 20.61% | All seven models passed |

With the four-attempt rule, the replay skipped **234 calls** and saved **12.51% of all tokens**. Passes went from 1,574 to 1,565. [See all four targets, the fixed limits and the nine misses](docs/retries.md#what-happened-on-mbpp).

### Bring one log

One line per run. Each step records the result of a check and the total tokens for that call.

```json
{"id":"job-7","model":"local","steps":[{"event":"fail","tokens":240},{"event":"pass","tokens":325}]}
```

Open the file in the [browser](https://sqa2022.github.io/agent-autotune/) or run `agent-autotune retries runs.jsonl --limit 3`. Add `--json` for the list of lost passes. The browser reads your file locally.

### Use a rule in your loop

```sh
agent-autotune retries --train train.jsonl --test test.jsonl --retain 95 --out policy.json
```

The CLI writes a policy only when every test model keeps enough late passes and saves tokens. Load the policy from [Python or JavaScript](docs/retries.md#use-the-policy), or [check it in CI](docs/retries.md#check-a-change-in-ci).

## Compare code editors on real Git fixes

An edit strategy that works on one repository can fail on another. Agent Autotune can also search for an editor, rerun the same choice on new code and show the patch behind each result.

On Qwen3 4B Instruct, the search picked a full file in a code block. Here’s what happened when we changed the repositories.

| Validation set | OpenCode Build | JSON replacement | Selected editor |
| --- | ---: | ---: | ---: |
| Eight repositories seen during development | 0/16 | 0/16 | **4/16** |
| Six new repositories | **2/12** | 0/12 | 0/12 |

Build fixed `split-on-first` in both rounds. The selected editor missed it twice, so the check blocked the switch.

```sh
agent-autotune demo --all
```

Open the printed HTML file, choose **New repositories**, then **Lost**. [All eight comparisons](docs/history.md) · [Download the report](https://github.com/sqa2022/agent-autotune/releases/download/v0.3.0/comparisons.html)

| What you have | Where to start |
| --- | --- |
| An existing agent or evaluation pipeline | [Export public jobs, grade the returned files and compare versions in CI](docs/external.md) |
| A local model and a choice of editors | [Search with Ollama and OpenCode](docs/guide.md#run-your-model) |
| A repository with past fixes | [Capture cases from pairs of Git commits](docs/cases.md) |
| An OpenCode upgrade | [Check the client without running a model](#check-an-opencode-upgrade) |

### Use a local model

Start [Ollama](https://ollama.com/) and install [OpenCode](https://opencode.ai/). The recorded comparisons used OpenCode 1.19.6. To work with Ollama alone, choose the `direct4` recipe.

```sh
ollama pull qwen3:4b-instruct
agent-autotune doctor
agent-autotune evolve --recipe credit4 --budget 60m --keep-edits --out trial
agent-autotune evolve --recipe fresh4 --budget 45m --keep-edits --reuse-search trial --prior-suite runner --out retest
agent-autotune gate retest --against trial
```

The first run tries editors on four repositories. Failed tool calls, rejected edits and broken modules guide the next proposals. If every editor scores zero, this recipe gives partial credit to changed files that pass some checks. It picks one policy before opening validation. A validation pass always requires every public and hidden test. [Search rules](docs/search.md)

The second run reuses only the search attempts and evaluates the same choice on six new repositories. The gate rechecks both sets of files and returns 2 if either comparison fails. A qualifying local run can [propose a tested diff](docs/guide.md#try-a-new-repair) through the CLI or [MCP](docs/guide.md#connect-an-mcp-client). It leaves the original file in place.

### Use a different harness

```sh
agent-autotune export --suite fresh --out jobs.jsonl
# Run your agent on jobs.jsonl. Write one {suite, id, source} per line.
agent-autotune grade answers.jsonl --suite fresh
agent-autotune grade answers.jsonl --suite fresh --against previous.jsonl
```

The exported jobs contain the issue, original module, supporting files and public examples. Keep the grader outside the agent's workspace. [Python example and GitHub Action](docs/external.md)

## Catch a regression after the tests pass

On `camelcase`, two different patches fixed capitalization after a digit. Both quietly dropped support for accented letters. Each passed the original tests. To find the counterexample, the grader changed one argument at a time and kept inputs where the parent and fixed revisions agreed.

```sh
agent-autotune stress direct4
```

![An input with an accented letter exposes a regression in two saved patches](docs/regression.png)

This example exits 2. The [extra checks](docs/stress.md) cover 515 inputs across 24 validation repositories. Each call runs in a fresh QuickJS context. The bundled tasks target synchronous JavaScript exports in individual files up to 64 KiB. They do not run entire repository test suites.

## Check an OpenCode upgrade

```sh
agent-autotune canary
```

A scripted local provider asks the installed client to read and edit a file, reconstruct two interleaved tool calls and finish a task after context compaction. The same check runs on Linux x64 in GitHub Actions.

```yaml
jobs:
  tool-calls:
    runs-on: ubuntu-latest
    steps:
      - uses: sqa2022/agent-autotune@v0.3.0
```

If the client passes but a model still prints tool calls as text, try `agent-autotune probe --model NAME`. This checks Ollama directly. On one [7B run](docs/history.md), all 76 attempts received tool definitions and none returned a call.

## Reference

[![CI](https://github.com/sqa2022/agent-autotune/actions/workflows/ci.yml/badge.svg)](https://github.com/sqa2022/agent-autotune/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/sqa2022/agent-autotune)](https://github.com/sqa2022/agent-autotune/releases/latest)

- [Retry logs, Python and JavaScript examples](docs/retries.md)
- [Guide and exit codes](docs/guide.md)
- [All eight comparisons, costs and reproduction commands](docs/history.md)
- [Original OpenCode prompt experiments](docs/runs.md) and [how to interpret them](docs/method.md)
- [Run the test suite or contribute a case](CONTRIBUTING.md)

The [release archive](https://github.com/sqa2022/agent-autotune/releases/latest) includes its runtime dependencies. Set `OPENCODE_BIN` for a client outside PATH or `OLLAMA_HOST` for a different loopback address. Use `--json` for machine-readable output.

## License

[MIT + NO CLAUDE (MITNC-1.0)](LICENSE) excludes Anthropic and its affiliates. The [repair logs](examples/retries/LICENSE) are from [Johin Johny Arimbur](https://github.com/Johin2/iterative-code-repair). [Upstream code](examples/NOTICES.md) and bundled dependencies retain their licenses.
