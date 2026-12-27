# What a 30-second deadline measured

The first comparison ran on a Windows laptop with an RTX 5060 Laptop GPU (8 GB) and 16 GB system RAM. Both models used Q4_K_M weights. The software was Node 24.19.0, OpenCode 1.19.6 and Ollama 0.40.26 with the CUDA 12 runner. This was a shared machine. A compiler was active during part of the run.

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

## Interpreting the results

A timeout is a failure to complete under this budget. A short deadline can conceal differences in repair quality. These numbers describe one client, one machine and this pack of small tasks. Do not use them to rank models. For a local comparison, begin with a single `check`, choose a deadline that permits several tool turns and keep it fixed across the two arms.
