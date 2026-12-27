# What a 30-second deadline measured

Five experiments ran on a Windows laptop with an RTX 5060 Laptop GPU (8 GB) and 16 GB system RAM. All three model tags used Q4_K_M weights. The software was Node 24.19.0, OpenCode 1.19.6 and Ollama 0.40.26 with the CUDA 12 runner. This was a shared machine. A compiler was active during part of the first comparison.

The recordings contain 26 search trials and 144 validation trials. No candidate qualified for installation. The [4B Instruct run](#qwen3-4b-instruct) shows a regression that repeated across both rounds.

## Can the client handle the tools?

[The canary record](../recordings/canary.json) shows all three checks passing on this installation. The provider was scripted. OpenCode actually read and edited the file, ran the test tool, reconstructed two interleaved calls and completed a compaction. No model weights were involved in this check.

## How the two prompts were selected

Each model got its own experiment. The search tried the standard Build instructions and two alternatives, `concise` and `serial`. Each got one attempt on pagination and one on header lookup. The selected challenger and the default then ran three times on each of six other functions. The comparison has 18 pairs per model. The task families cover default values, route matching, median calculation, CSV escaping, retry scheduling and line-item totals.

Start Ollama with a 16,384-token context, one parallel request and one loaded model. The full run used a local-only server with a 20-minute keep-alive. Download the matching tags, then check their digests against the manifests. Tags may change over time.

```sh
ollama pull qwen3:1.7b
ollama pull qwen3:4b
agent-autotune doctor --json
agent-autotune canary --json
agent-autotune tune --model qwen3:1.7b --profiles concise,serial --steps 5 --repeats 3 --timeout 30s --budget 2200s --full --out runs/1.7b
agent-autotune tune --model qwen3:4b --profiles concise,serial --steps 5 --repeats 3 --timeout 30s --budget 2200s --full --out runs/4b
```

Both runs finished the scheduled comparison irrespective of screening timeouts. Use `--full` to reproduce that behavior. The CLI now stops after search when every attempt times out. The recorded runs predate the per-request latency fields. Missing token totals are left blank.

## Qwen3 1.7B

[View the 42 trials](../recordings/qwen3-1.7b.json) or run `agent-autotune demo --model qwen3:1.7b`.

| Validation | Solved | Timed out | Total elapsed |
| --- | ---: | ---: | ---: |
| Default | 0/18 | 16 | 534.9 s |
| Concise | 0/18 | 14 | 514.8 s |

Search used 140.0 seconds across six attempts. Both the default and concise prompts fixed the pagination bug in search. Neither transferred a passing repair to the other six tasks within the limit.

In 31 of the 36 validation trials, the first batch of calls included both a read and an edit. The model had to supply the edit arguments before it saw the read result. Twenty-eight trials had at least one failed edit. Four final files passed the public examples but failed hidden inputs. These counts overlap.

The server log reported a prompt-cache limit of 8,192 MiB. Peak observed occupancy was 8,137 MiB. Eleven restores had a median duration of 2.51 seconds and a maximum of 17.97 seconds. A single restore could consume over half a trial's deadline. The log doesn't identify the cause of each timeout.

![Per-task results for the Qwen3 1.7B run](inspection.png)

## Qwen3 4B

[View the 42 trials](../recordings/qwen3-4b.json) or run `agent-autotune demo --model qwen3:4b`.

| Validation | Solved | Timed out | Total elapsed |
| --- | ---: | ---: | ---: |
| Default | 0/18 | 17 | 542.0 s |
| Concise | 0/18 | 14 | 531.2 s |

All six search attempts timed out in 181.6 seconds combined. Of the 36 validation attempts, 34 had no observed structured call before the trial ended. Nineteen contained at least one response with a `length` finish. No attempt changed the source file. None of the five attempts that finished before the deadline issued a structured tool call.

## Does less thinking help?

For the [follow-up run](../recordings/qwen3-1.7b-direct.json), both arms used Qwen3 1.7B with llama-server's host prompt cache disabled. I set `LLAMA_ARG_CACHE_RAM=0` for the Ollama process only and verified the disabled state in its startup log. The earlier runs used a different server setting and occurred under different system load, so this comparison cannot measure the effect of caching.

```sh
agent-autotune tune --model qwen3:1.7b --profiles direct --steps 5 --repeats 2 --timeout 30s --budget 18m --out runs/direct
agent-autotune demo --profile direct
```

| Validation | Solved | Timed out | Total elapsed | Reported tokens |
| --- | ---: | ---: | ---: | ---: |
| Default | 0/12 | 8 | 303.1 s | 140,814 |
| Direct | 0/12 | 0 | 75.5 s | 167,779 |

The proxy confirmed `reasoning_effort: "none"` in every direct trial, including the two search trials. Eleven of the twelve validation attempts under that setting had a read permission error and left the file unchanged. In the default arm the second `zero-retries` trial left a correct file but exceeded the deadline. Timed-out requests can have partial usage. No profile qualified for installation.

## Does writing the whole file help?

The next [28 trials](../recordings/qwen3-1.7b-rewrite.json) used eight new tasks. Both arms requested `reasoning_effort: "none"` with the same cache setting as the direct run. The only change was the prompt. The `rewrite` prompt asks the agent to read first and write a complete replacement for a short file.

```sh
agent-autotune tune --model qwen3:1.7b --profiles rewrite --no-thinking --pack transfer --steps 5 --repeats 2 --timeout 30s --budget 17m --full --out runs/rewrite
agent-autotune demo --profile rewrite
```

| Validation | File changed | Solved | Total elapsed | Reported tokens |
| --- | ---: | ---: | ---: | ---: |
| Default | 0/12 | 0/12 | 95.3 s | 193,435 |
| Rewrite | 10/12 | 0/12 | 97.1 s | 103,123 |

All twelve default attempts had a read permission error. None of the rewrite attempts did. The rewrite prompt asks for an exact relative path as well as a full replacement, so this comparison cannot separate those two changes. Open `signed-angle` in the report. Both rewrite attempts passed the public example but got four of the five hidden angles wrong.

## Qwen3 4B Instruct

This [30-trial run](../recordings/qwen3-4b-instruct.json) used the original tasks, a separate model digest and `LLAMA_ARG_CACHE_RAM=0`. No reasoning override was requested. The search compared `concise` and `rewrite` with the standard Build prompt. Only the default solved a search task. Of the two challengers, `concise` had fewer timeouts and went on to validation.

```sh
ollama pull qwen3:4b-instruct
agent-autotune tune --model qwen3:4b-instruct --profiles concise,rewrite --steps 5 --repeats 2 --timeout 30s --budget 20m --full --out runs/instruct
agent-autotune demo --model qwen3:4b-instruct
```

| Validation | Solved | Timed out | Total elapsed | Reported tokens |
| --- | ---: | ---: | ---: | ---: |
| Default | 4/12 | 0 | 94.2 s | 166,266 |
| Concise | 0/12 | 1 | 100.3 s | — |

The standard prompt fixed `backoff-cap` and `nested-items` in both rounds. OpenCode reported a read permission error in one standard run and all twelve short-prompt runs. The shorter prompt left every validation file unchanged. One request timed out without a token count, so the report omits the total for that arm.

The trial allows reads only of `source.js` and `tests.json`. The ledger keeps error categories and omits file paths. These failures measure the model and client operating under those rules. The recording cannot tell us which paths were requested.

Select **Changed** to see the four lost pairs. The first round of `csv-quotes` shows a different kind of failure. OpenCode changed the file, but the grader could not load the saved JavaScript.

## Interpreting the results

A timeout is a failure to complete under this budget. A short deadline can conceal differences in repair quality. These numbers describe one client, one machine and two packs of small tasks. Do not use them to rank models. For a local comparison, begin with a single `check`, choose a deadline that permits several tool turns and keep it fixed across the two arms.
