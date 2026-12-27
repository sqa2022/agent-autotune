# Agent Autotune

[![CI](https://github.com/sqa2022/agent-autotune/actions/workflows/ci.yml/badge.svg)](https://github.com/sqa2022/agent-autotune/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/sqa2022/agent-autotune)](https://github.com/sqa2022/agent-autotune/releases/latest)

**Did OpenCode actually fix the file?** Run it on a small bug, follow the tool calls and check the result with tests the model never sees. Compare settings on the same Ollama model before changing your project.

```sh
npx --yes https://github.com/sqa2022/agent-autotune/releases/download/v0.1.0/agent-autotune-0.1.0.tgz demo
```

The demo opens no server. It turns a recorded run into a single HTML file. You need Node.js 22.14+ and no model or API key.

## Check your setup

```sh
npm install -g https://github.com/sqa2022/agent-autotune/releases/download/v0.1.0/agent-autotune-0.1.0.tgz
agent-autotune canary
```

`canary` drives your installed **OpenCode 1.x** with a scripted local provider. It checks three things that can break even when chat works.

- Can the client read a fresh value, edit a file and run a test?
- Can it reconstruct two interleaved calls and return both results under the right IDs?
- After an actual context summary, does it carry the new information forward and finish the edit?

Here is the trace from one Windows run.

```text
OpenCode 1.19.6 · scripted loopback provider · no model
edit          pass            4.9s   read → edit → checks_run
parallel      pass            6.0s   read → read → edit → checks_run
compaction    pass            5.0s   read → edit → checks_run
```

For a live run, start [Ollama](https://ollama.com/download), then pick a local model from `doctor`. Use [OpenCode](https://opencode.ai/) 1.19.6 to match the published runs.

```sh
agent-autotune doctor
agent-autotune check --model qwen3:1.7b
agent-autotune probe --model qwen3:1.7b
```

`check` goes through OpenCode. `probe` talks directly to Ollama and asks the model to submit values it can only get from tool results. These commands make independent requests. A difference tells you what to inspect next.

## Catch a client regression in CI

Add the canary to a GitHub Actions workflow. On Linux x64 it installs OpenCode 1.19.6. To test a different build, pass the path of an existing executable as `opencode-bin`.

```yaml
jobs:
  tool-calls:
    runs-on: ubuntu-latest
    steps:
      - uses: sqa2022/agent-autotune@v0.1.0
```

## Compare settings

```sh
agent-autotune tune --model qwen3:1.7b --budget 20m --out runs/first
```

The default run uses two tasks to pick a prompt, then compares it with the standard Build prompt on six different tasks, twice per task. Each run gets a new directory. Only the example source and public test inputs go into it. The grader checks the saved file in QuickJS WebAssembly.

Open `runs/first/report.html` to see which cases changed, how often the agent timed out and how many tokens each successful repair cost. Expand a task to see what the model requested and which results OpenCode sent back. If a task failed, `repro.md` gives you a one-task command.

```sh
agent-autotune check --model qwen3:1.7b --task zero-retries --profile concise
agent-autotune tune --model qwen3:1.7b --budget 20m --out runs/first --resume
```

The run stops early if every search attempt times out. Give each trial more time in a fresh directory with `--timeout 90s`, or add `--full` to the resume command to finish the comparison at the original deadline.

In the [30-second pilot](docs/runs.md), four files passed the public examples but failed on hidden inputs. The report kept the original setup.

![Qwen3 1.7B validation report showing timeouts, failed edits and hidden test failures](docs/inspection.png)

## Try a measured change

A candidate must pass the [validation rule](docs/method.md#the-search). A single lost pair blocks installation. The default command previews a new project agent.

```sh
agent-autotune apply runs/first
agent-autotune apply runs/first --write
opencode --agent local-tuned
agent-autotune undo --write
```

Run those commands in the project where you want the agent. You need a working `ollama/<model>` provider there. Installation rechecks the model digest, server and OpenCode versions. It adds `.opencode/agents/local-tuned.md` and a receipt, leaves Build alone and refuses to overwrite files. Undo checks the receipt and keeps any edits you made. Recorded demos cannot be installed.

## Bring a bug

Copy [the task pack](examples/maintenance.json), then edit one function, its issue and the expected answers. Keep at least one task in each split. Use distinct task families so a tuned prompt has to transfer to a different bug.

```sh
agent-autotune validate --pack tasks.json
agent-autotune tune --model qwen3:1.7b --pack tasks.json --budget 20m --out runs/custom
```

The first release handles short repairs to synchronous JavaScript functions with primitive return values. Agents have no shell tool in a trial. The tool server only runs the supplied tests.

## Troubleshooting

| Symptom | First check |
| --- | --- |
| The model prints a tool call as text | Compare `canary` with `probe --model MODEL`. Check for `plain-text` and `partial-batch`. |
| A tool edit fails before the model reads the file | Open a task and look for reads and edits in the same batch. Include `serial` in your search. |
| A reasoning model runs out of time | Try `check --model MODEL --profile direct`. Verify the setting reached the provider before comparing. |
| A fast GPU still takes seconds between requests | Run `agent-autotune cache server.log` on an existing Ollama log to inspect prompt-cache restore times. |

## Reference

- [Experiment design, settings and failure labels](docs/method.md)
- [Recorded runs, hardware and commands](docs/runs.md)
- [Development and test instructions](CONTRIBUTING.md)

The CLI accepts a loopback Ollama host via `--host` or `OLLAMA_HOST`. Use `--opencode` or `OPENCODE_BIN` for a nonstandard executable location. Run `agent-autotune --help` for limits and `--json` for machine-readable results. The [release archive](https://github.com/sqa2022/agent-autotune/releases/latest) includes its runtime dependencies.

## License

[MIT + NO CLAUDE (MITNC-1.0)](LICENSE). The license includes an exclusion for Anthropic and its affiliates. Bundled third-party dependencies retain their own licenses.
