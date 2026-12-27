# Does the same editor work on new repositories?

This is a prospective follow-up to the [partial credit comparison](sparse-protocol.md). We saw improvements on the runner suite while choosing this follow-up. Freeze the search and both controls. The only new tasks are the six repositories in [fresh-revisions.json](../examples/fresh-revisions.json). None has appeared in any earlier suite. The six cases were chosen by hand for a reproducible behavior change on JSON inputs, a standalone JavaScript export and a permissive license. No model output on these six tasks was available at selection time.

The compact suite digest is `207cb0be173bb028f7117f278af54661efe04935abd64907e81c1c9823f13710`. The suite shares the four search tasks with the earlier experiments. The search order, issue text, source, context and both sets of examples must be identical. Replay the 28 search rows from the local `credit4` run, including failed edits. Select once with the unchanged fallback. The selected editor must return a complete file in a fenced JavaScript block.

Run Qwen3 4B Instruct with the same Ollama and OpenCode versions, four steps per attempt and a 45-second deadline. Use two rounds for OpenCode Build, direct JSON substitution and the selected editor. Rotate order as in the previous run. Keep every completed attempt including timeouts. Resume interruptions without rerunning recorded trials.

Report all 36 new attempts. Compare gains and losses against both controls, the exact two-sided sign test by repository, timeouts, cost and the existing [adoption rule](search.md). After scoring, check passing files against the 122 additional agreement cases generated before this run. A failed extra check does not rewrite the original result. Keep this follow-up separate from the exploratory comparison. Public repositories can occur in training data.

```sh
agent-autotune evolve --recipe fresh4 --budget 45m --keep-edits --reuse-search ./credit4 --prior-suite runner --out ./fresh4
```

Use a local search directory from the matching version and model. Packaged recordings are read-only.
