# Agent Autotune

[![CI](https://github.com/sqa2022/agent-autotune/actions/workflows/ci.yml/badge.svg)](https://github.com/sqa2022/agent-autotune/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/sqa2022/agent-autotune)](https://github.com/sqa2022/agent-autotune/releases/latest)

**Should you change how your coding agent edits files?** Replay bugs from Git history, compare editors on the same model and see exactly which repairs you would lose.

The search picked a full file in a code block for Qwen3 4B Instruct. That editor solved **4 of 16** attempts. OpenCode Build and a handpicked JSON edit each solved **0 of 16**. We kept the editor, model and search data fixed and changed the repositories.

| Validation set | OpenCode Build | JSON replacement | Selected editor |
| --- | ---: | ---: | ---: |
| Eight repositories seen during development | 0/16 | 0/16 | **4/16** |
| Six new repositories | **2/12** | 0/12 | 0/12 |

**Keep the default.** Build fixed `split-on-first` in both rounds. The selected editor missed it twice. The first comparison passed the local adoption rule. The retest blocked the switch.

[Open the results](docs/history.md) · [Download the offline report](https://github.com/sqa2022/agent-autotune/releases/download/v0.2.0/comparisons.html) · [Test your own agent](docs/external.md)

```sh
npx --yes https://github.com/sqa2022/agent-autotune/releases/download/v0.2.0/agent-autotune-0.2.0.tgz demo --all
```

Use Node.js 22.14 or newer. Open the printed HTML file. Choose **New repositories** in the recording menu, then **Lost** to inspect the missed repair. The demo regrades saved files locally. It needs no model or API key.

![Two evaluations of the same editor on different repositories](docs/history.png)

## Run your own comparison

```sh
npm install -g https://github.com/sqa2022/agent-autotune/releases/download/v0.2.0/agent-autotune-0.2.0.tgz
```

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
      - uses: sqa2022/agent-autotune@v0.2.0
```

If the client passes but a model still prints tool calls as text, try `agent-autotune probe --model NAME`. This checks Ollama directly. On one [7B run](docs/history.md), all 76 attempts received tool definitions and none returned a call.

## Reference

- [Guide and exit codes](docs/guide.md)
- [All eight comparisons, costs and reproduction commands](docs/history.md)
- [Original OpenCode prompt experiments](docs/runs.md) and [how to interpret them](docs/method.md)
- [Run the test suite or contribute a case](CONTRIBUTING.md)

The [release archive](https://github.com/sqa2022/agent-autotune/releases/latest) includes its runtime dependencies. Set `OPENCODE_BIN` for a client outside PATH or `OLLAMA_HOST` for a different loopback address. Use `--json` for machine-readable output.

## License

[MIT + NO CLAUDE (MITNC-1.0)](LICENSE) excludes Anthropic and its affiliates. [Upstream snapshots](examples/NOTICES.md) and bundled dependencies retain their respective licenses.
