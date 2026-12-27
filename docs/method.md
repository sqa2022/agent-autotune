# How a run works

Agent Autotune tests the installed OpenCode 1.x executable against a local Ollama model. Each trial uses a fresh, controlled Build session. Your personal prompt, plugins, MCP servers and working tree are outside the comparison. Install a passing profile as a separate project agent if you want to try it on your own code.

## Start with the smallest test

| Question | Command | Positive evidence |
| --- | --- | --- |
| Can this OpenCode build execute a tool and pass its result back? | `agent-autotune canary` | Real file edit, both parallel IDs, summary marker, local test result |
| Does Ollama return usable structured calls? | `agent-autotune probe --model MODEL` | A second call submits unpredictable values returned by the first call or pair of calls |
| Can the two work together? | `agent-autotune check --model MODEL` | A fresh value appears in a tool result and in a correct file |
| Would a different setting help? | `agent-autotune tune --model MODEL --budget 20m` | Matched trials on unseen tasks |
| Where did the time go? | `agent-autotune cache PATH_TO_LOG` | Aggregate llama-server prompt cache timings, if present |

The canary runs the actual executable against a scripted loopback provider. It needs no Ollama server. For the parallel case the provider interleaves two sets of argument fragments. It checks the tool results against their original IDs. For compaction it reports a synthetic 15,830 tokens on the first turn to trigger OpenCode's automatic compaction. The summary request must contain the read result. The next tool-enabled request must contain a fresh marker from the summary. The agent must still edit the file and call the test tool. These fixtures check client behavior. They are excluded from every model score.

The direct probe makes a separate generation through `/v1/chat/completions`. It first requests one lookup, then two in a single response. A model that prefers sequential calls may return `partial-batch`. That alone cannot establish that a client dropped a call. A successful probe and a failed OpenCode run are a reason to inspect the two paths. They use different prompts and tools.

## Fixed conditions

The CLI resolves the model name through Ollama's `/api/tags` and checks the digest and server version before and after each completed trial. It sends a one-token generation before running the tasks to warm up the model. Each invocation, including a resume, records its own warm-up time. The time budget starts before warm-up. Budget checks stop new trials and interrupt the active client. Cleanup and model identity checks can extend wall time slightly.

Agent Autotune starts a loopback proxy on a random port with a private path. It forwards the original chat body and returns the stream to OpenCode. It records tool names, finish reasons, settings, usage and which call IDs received results. It saves no raw IDs, prompts, arguments, replies, local paths or code in the trial ledger. Timing on new runs spans the request to the end of each response. Other time includes CLI startup, tools, grading and any gaps between requests. Overlapping requests can make the summed request time exceed elapsed time.

Every trial starts a new OpenCode process and temporary home. The provider is `@ai-sdk/openai-compatible`. The adapter declares a 16,384-token context and 1,536-token output limit to OpenCode. Actual server context depends on your Ollama configuration. Automatic compaction is off in coding trials. The compaction canary enables it explicitly. Five model steps and 60 seconds per trial are the CLI defaults.

Only `read`, `edit`, `write` and `checks_run` are offered. The file rules admit reads of `source.js` and `tests.json` and edits to `source.js`. The local test server accepts no command or path arguments. Generated source runs in WebAssembly QuickJS with no Node APIs, an 8 MiB heap, a bounded stack and a 100 ms interrupt deadline per input. The host compares primitive results. Each case gets a fresh VM. Use a trusted local OpenCode binary and Ollama server. Application permissions do not provide OS-level isolation.

## The search

Each candidate changes one OpenCode configuration field. The settings live in [profiles.js](../src/profiles.js).

| Profile | Build setting | What to look for |
| --- | --- | --- |
| `default` | Unmodified Build prompt and reasoning settings | Control within the fixed harness |
| `concise` | Replaces `prompt` with a short edit and verification instruction | Shorter input and fewer detours |
| `serial` | Replaces `prompt` with a sequential workflow and the Qwen `/no_think` cue | Waiting for file contents before editing |
| `direct` | Requests `reasoningEffort: "none"` | A shorter generation on providers that support this setting |
| `rewrite` | Replaces `prompt` with a file-size-aware instruction | Writing back short files when exact text replacement keeps failing |

`serial` changes the prompt as a whole. Its individual instructions are not separately identified. A model can ignore a cue. `direct` is opt-in. The proxy must see `reasoning_effort: "none"` on the wire. A setting observed on a request does not prove that the model followed it.

To isolate a prompt change under a fixed generation setting, pass `--no-thinking`. All arms must then send `reasoning_effort: "none"`. Do not also include `direct`, which would be identical to the control. The report labels the baseline as `default` for the standard Build prompt and shows the shared reasoning setting.

1. Try the baseline and each candidate once on each search task. The default list is `concise,serial`.
2. Rank the candidates by fewer missing observations, more passes, fewer timeouts, lower reported tokens when comparable and lower elapsed time. Exact ties use list order. The selection names a challenger even if all search runs fail.
3. Freeze the challenger. Run only the baseline and this profile on the validation tasks. Alternate which goes first across tasks and rounds. Each pair starts from the same source and tests. Generation is stochastic. Repeat runs on one task describe variability on that task.
4. Grade the file independently after the client exits. A pass requires an observed setting, a tool dispatch, a changed file and all visible and hidden cases passing before the timeout. The optional public test call is reported separately. An unfinished client counts as a timeout even if the file left behind passes.
5. Keep the defaults unless the following decision rule is satisfied.

A run must be complete, include at least two rounds and three distinct validation families, and have no client, provider or missing-setting failures in the two compared arms. The candidate cannot lose search passes, introduce a losing validation pair or increase the number of validation timeouts. Then it must meet one of two conditions.

- Recover passing results on at least two distinct validation tasks.
- Pass every pair in both arms, reduce total reported tokens by at least 15% and take at most 10% more total time.

These thresholds are conservative product choices. They carry no statistical confidence claim. The validation pack is public. When developing your own profiles, reserve new families for a final comparison.

If all search runs time out, the CLI saves a partial report and skips validation. Increase `--timeout` in a new directory, or add `--resume --full` to continue with the original limit.

## Reading a report

| Label | Observation |
| --- | --- |
| `no-call` | No structured tool call reached the proxy |
| `no-dispatch` | A call arrived but no corresponding client tool event was seen |
| `no-edit` | The final source is missing, too large or unchanged |
| `failed-tests` | A changed file failed public or hidden tests |
| `missing-result` | The smoke value was absent from the tool results returned to the model |
| `unobserved` | No tool-enabled request confirmed the requested setting |
| `client-error` / `provider-error` | Client exit, client error event, HTTP error or incomplete stream |
| `timeout` | The per-trial deadline expired |

The grader checks the file even when a trial times out. When a test fails, `testFailure` describes the saved file. `missing-source` means the file was absent, empty or over 32 KiB. A `load-error` occurred while evaluating the file. A `call-error` occurred while invoking the function, including when it exceeded a runtime limit. An `unexpected-value` means the return type or value was wrong. Public test failures take precedence. Older recordings omit this field.

Time and tokens per pass divide **all** attempts in that arm by completed passes. Search and warm-up are separate. Usage comes from the stream, falling back to OpenCode when its completed step counts match. A missing total stays unknown. Interrupted generations may report only partial usage.

`manifest.json` holds the run identity. `trials.jsonl` is flushed after every complete trial. `report.json` contains both and a recomputable decision. `report.html` works offline. A qualified run also writes `candidate.json` for inspection. It shows the tested Build override. Applying through the CLI creates a separate primary agent instead of changing Build.

For an interrupted tune, repeat the command with the original `--out` and `--resume`. The budget applies to the new invocation. A different model, server, OpenCode version, Node version, platform, pack, timeout, steps, profiles or repeat count requires a new directory. After a hard crash check the PID in `run.lock` before removing a stale lock. A partially written trailing row is discarded. Invalid complete rows stop the run.

For a failure, `repro.md` contains a one-case invocation and a compact turn table. You can run a single case with the same flags.

```sh
agent-autotune check --model qwen3:1.7b --task median --profile serial --timeout 45s --steps 5
```

`agent-autotune cache server.log` reads existing llama-server counters line by line. It shows peak observed occupancy and nearest-rank median, p95 and maximum for each operation. An update may include a save or restore. Do not sum these durations. If the file contains several sessions the statistics cover all of them. The command does not create a log or change a server setting.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Completed successfully. A tune that keeps the defaults is a valid result. |
| 1 | Setup, argument, file or runtime error |
| 2 | A check, canary or direct probe did not pass |
| 3 | Incomplete experiment or all search attempts timed out |
| 130 | Interrupted run |

## Custom tasks

Copy [maintenance.json](../examples/maintenance.json). Each object holds a unique `id`, a `family` that belongs to only one split, a `split` of `search` or `validation`, a one-line `issue`, a JavaScript `source` and its function name `fn`. Use plain, synchronous JavaScript without module imports. Each test is `[arguments, expected]`. Use strings, booleans or finite numbers for expected results. Include at least one failing public test and one hidden test. Only the public inputs and expected values are written to the workspace.

```sh
agent-autotune validate --pack tasks.json
agent-autotune tune --model qwen3:1.7b --budget 20m --pack tasks.json --out runs/custom
```

Keep a pack small while developing. The harness measures short function repairs. It does not measure repository navigation, package installation, shell use or long feature work.
