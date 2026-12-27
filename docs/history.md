# Local editing results

The test starts from a real Git parent. The model gets an issue, the old module and public examples. A repair has to change the file, finish in time and pass every public and hidden check. [Rebuild the suites](cases.md) or [recheck the saved files](guide.md) without sending another model request.

## What changed the result

**The tools never ran on the 7B OpenCode comparison.** All 76 attempts included tool definitions. None produced a tool call. Qwen2.5 Coder 7B did change files when called through Ollama’s structured output interface. The difference includes the prompt, call protocol and step limit. Treat the two runs as a diagnostic comparison.

**Two solves can hide a regression.** In `direct7`, all three setups scored 2/20. The full-file default solved both rounds of `camelcase`. The selected and manual edits solved both rounds of `replace-string` instead. The two-sided sign test against the default has one positive and one negative repository, p = 1. The selected policy lost passing trials and failed the adoption rule.

**An edit can break inputs absent from the original tests.** On `direct4`, four passing attempts produced two distinct patches for `camelcase`. Both broke the capitalization of accented letters. [Inspect the counterexample](stress.md). The extra checks were developed after seeing the first patches and do not change the original scores.

**A cheap editor can win without editing anything.** All 28 `text4` search attempts missed at least one check. The cost tiebreaker picked a literal substitution that had left every search file unchanged. [Partial credit](sparse-protocol.md) on those same search attempts selected fenced code instead. Its mean fraction of passing checks was 0.40625 with zero for unchanged or unusable files. The next run used entirely new validation attempts. It reused the eight repositories, so this comparison is exploratory.

**The new selector passed the first gate.** In `credit4` the selected editor solved 4/16 attempts across three of eight validation repositories. Both controls scored 0/16. The default timed out eight times, the manual control nine times and the selected editor four times. The two-sided sign test against each control gives p = 0.25. All four passing edits also passed their 95 extra checks. A separate `fix` invocation on the [duration parser](../examples/repair/duration.js) failed its public case and passed 4/7 hidden cases. It produced no patch.

**The improvement did not carry over.** We froze the editor and [six new repositories](fresh-protocol.md) before starting the next 36 attempts. The default solved `split-on-first` twice. The selected editor and the manual control each solved 0/12. The paired comparison with Build has one negative repository and five ties (p = 1). There was no discordant repository against the manual control. The two successes on one task count as one repository vote. The selected editor missed a passing task, so the retest blocks adoption.

In the first `split-on-first` attempt the selected editor returned an empty array for an empty separator, but still returned `[string]` when the separator was missing. In `dlv` it handled a null intermediate value but incorrectly replaced a null final value with the fallback. Both failures are visible in the offline report.

## All validation attempts

552 distinct attempts and 4281 original test cases scored, including search. Reused search rows count once.

| Run | Setup | Pass | Extra failures | Changed | Timeout | Seconds | Top miss |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| [history4](../recordings/history4/report.json) | Default | 0/20 | — | 9 | 2 | 482.8 | Text mismatch (11) |
|  | Manual | 1/20 | 1 | 10 | 5 | 600.4 | Text mismatch (8) |
|  | Retest | 2/20 | 1 | 11 | 4 | 536.6 | Text mismatch (8) |
| [history7](../recordings/history7/report.json) | Default | 0/20 | — | 0 | 0 | 122.6 | No call (20) |
|  | Manual | 0/20 | — | 0 | 0 | 105.9 | No call (20) |
|  | Learned | 0/20 | — | 0 | 0 | 111.1 | No call (20) |
| [direct4](../recordings/direct4/report.json) | Default | 2/20 | 2 | 20 | 5 | 577.1 | Broken module (10) |
|  | Manual | 0/20 | — | 0 | 6 | 667.3 | Rejected call (14) |
|  | Retest | 2/20 | 2 | 20 | 5 | 574.7 | Broken module (10) |
| [direct7](../recordings/direct7/report.json) | Default | 2/20 | 2 | 16 | 7 | 729.4 | Broken module (8) |
|  | Manual | 2/20 | 0 | 4 | 6 | 544.4 | Rejected call (10) |
|  | Learned | 2/20 | 0 | 5 | 2 | 294.8 | Rejected call (13) |
| [runner4](../recordings/runner4/report.json) | Default | 0/16 | — | 13 | 3 | 293.5 | Public test (8) |
|  | Manual | 0/16 | — | 0 | 8 | 498.5 | Rejected call (8) |
|  | Learned | 0/16 | — | 16 | 3 | 454.5 | Broken module (6) |
| [text4](../recordings/text4/report.json) | Default | 0/16 | — | 10 | 6 | 402.6 | Timeout (6) |
|  | Manual | 0/16 | — | 0 | 8 | 515.0 | Timeout (8) |
|  | Learned | 0/16 | — | 0 | 8 | 515.8 | Rejected call (8) |
| [credit4](../recordings/credit4/report.json) | Default | 0/16 | — | 13 | 8 | 450.8 | Timeout (8) |
|  | Manual | 0/16 | — | 0 | 9 | 515.4 | Timeout (9) |
|  | Learned | 4/16 | 0 | 11 | 4 | 381.2 | Timeout (4) |
| [fresh4](../recordings/fresh4/report.json) | Default | 2/12 | 0 | 7 | 3 | 282.9 | Text mismatch (4) |
|  | Manual | 0/12 | — | 2 | 4 | 351.5 | Rejected call (8) |
|  | Learned | 0/12 | — | 6 | 3 | 234.2 | Public test (3) |

**Extra failures** counts passing attempts that failed at least one [additional regression case](stress.md). A dash means no passing attempts. **Changed** counts edited final files, including broken files and timeouts. **Top miss** reports the most frequent failure category. Seconds include misses and exclude search. The [reports](https://github.com/sqa2022/agent-autotune/releases/tag/v0.2.0) include individual turns and available token counts. Interrupted requests can have incomplete usage.

## How much did search cost?

| Recording | Model and suite | Search | Selected editor |
| --- | --- | --- | --- |
| [history4](../recordings/history4/report.json) | Qwen3 4B · history | 20 attempts, 983.0 s | OpenCode default |
| [history7](../recordings/history7/report.json) | Qwen2.5 Coder 7B · history | 16 attempts, 128.0 s | Literal edit with a shorter instruction |
| [direct4](../recordings/direct4/report.json) | Qwen3 4B · history | 20 attempts, 171.5 s | Full file in JSON |
| [direct7](../recordings/direct7/report.json) | Qwen2.5 Coder 7B · history | 20 attempts, 294.8 s | Literal edit with checks for syntax, behavior and public results |
| [runner4](../recordings/runner4/report.json) | Qwen3 4B · runner | 28 attempts, 387.4 s | Retry a failed literal edit with a line range, then a full file |
| [text4](../recordings/text4/report.json) | Qwen3 4B · runner | 28 attempts, 455.8 s | Literal edit |
| [credit4](../recordings/credit4/report.json) | Qwen3 4B · runner | Regraded the 28 text4 rows | Full file in a fenced code block |
| [fresh4](../recordings/fresh4/report.json) | Qwen3 4B · fresh | Same search again | Same editor as credit4 |

All three suites use the same four search repositories. The [history suite](../examples/revisions.json) holds out ten other repositories. The [runner suite](../examples/runner-revisions.json) reserves eight more. The [fresh suite](../examples/fresh-revisions.json) contains six additional repositories. Each comparison rotates the three setups across tasks, then repeats with a different starting order. A **Retest** repeats the default when it wins search. Differences between these two arms measure run-to-run variation. The unit for the sign test is the repository, with net wins across rounds and ties excluded. See [search and adoption rules](search.md).

- [OpenCode](protocol.md) uses the Build prompt, manual instructions, or the selected configuration. Six steps and 60 seconds per attempt.
- [Direct editing](structured-protocol.md) compares full-file JSON, literal substitution and a selected strategy. Three steps and 60 seconds per attempt.
- [Runner selection](runner-protocol.md) compares OpenCode Build, direct literal replacement and the selected interface. Four steps and 45 seconds per attempt. The [text follow-up](format-protocol.md) allows two plain text formats after structured failures. The [partial credit comparison](sparse-protocol.md) changes the selection rule only. The [retest](fresh-protocol.md) changes only the validation repositories.

These tasks exercise individual JavaScript files, often in small utility libraries. The results do not measure full repository maintenance. The repositories are public and may be familiar to the models.

## Reproduce

```sh
agent-autotune demo --all
agent-autotune audit direct7 --json
agent-autotune stress direct4
agent-autotune compare text4 credit4 --verify
agent-autotune gate fresh4 --against credit4
```

The stress command exits 2 on this example because the extra checks catch a regression. The paired gate also returns 2 on recordings. To rerun an entire experiment, use `evolve --recipe NAME --budget 90m --keep-edits --out NEW_DIR`. A fresh recipe starts with a new search. For an exact comparison of the two selectors on one local search, follow [the reuse example](guide.md#revisit-a-search).

Hardware was a Windows x64 laptop with an NVIDIA GeForce RTX 5060 Laptop GPU. Software was Node 24.19.0, Ollama 0.40.26 and OpenCode 1.19.6. Both models used Q4_K_M quantization. Ollama used a 16,384-token context, a single loaded model, one request at a time and `LLAMA_ARG_CACHE_RAM=0`. Runs continued from the last completed row after interruptions. The 7B direct comparison resumed after 46 trials when a local metadata request failed. The ledger records timed-out attempts. It excludes interruptions before a complete row could be saved.

Run `node scripts/scorecard.js` in a checkout to regenerate the validation table from the saved files. CI checks it against this page.
