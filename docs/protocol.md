# Historical repair protocol

Run OpenCode 1.19.6 against local Qwen3 4B Instruct and Qwen2.5 Coder 7B separately. Use the same 16,384-token Ollama context, one loaded model and one request at a time. Disable the llama-server host prompt cache. Allow six steps, 60 seconds per attempt and two validation rounds. Keep client permissions and model identity fixed between arms except for the explicit edit interface.

The [fixture](../examples/history.json) has SHA-256 `a02a5897f39652c1b6af177038db8dd6dae48cda3a5dbccbbc5f273c506c4869` over the compact JSON serialization. Four repositories are available for search. Ten other repositories supply the final tasks. The files are historical snapshots of individual JavaScript modules. Issue descriptions and test inputs were written for this study. Expected outputs come from the fixed revisions.

Start search on the stock Build prompt. Allow up to two proposals per generation for two generations. Select an edit policy using search results only. Write it to disk before the first validation trial. If no change wins the search, keep the control as a separate replicate. A single pair of shorter and longer file branches is allowed only if it recovers a search pass.

Rotate three conditions across tasks and rounds. The baseline uses the stock prompt and native edits. The manual reference instructs the agent to read a relative path, make a minimal edit and run tests. The learned arm uses the selected policy. All three receive identical issue text and public examples. Each starts in a fresh directory. Grade the final file independently. Count timeouts and failures as misses.

Report completed passes, pair wins and losses, latency and usage for every arm. Treat a repository as one unit for a paired two-sided sign test on net passes across repeats. Report search cost separately. Do not pool model runs. Release the ledger even if the learned arm loses.

For local use, require zero losses against the baseline, no extra timeouts, no fewer passes than manual guidance, two rounds, three validation families and no client, provider or observation errors. Require wins in at least two families, or full success for both compared arms with at least 15% fewer tokens and at most 10% more total time. This is a deployment preference, not a significance threshold.
