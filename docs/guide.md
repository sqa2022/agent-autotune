# Using Agent Autotune

[Inspect retry costs](retries.md) · [Export jobs for your own agent](external.md)

## Start with an existing comparison

Use Node.js 22.14 or newer. The release tarball includes both QuickJS packages.

```sh
npm install -g https://github.com/sqa2022/agent-autotune/releases/download/v0.3.0/agent-autotune-0.3.0.tgz
agent-autotune demo --recording credit4 --out example
```

Open `example/report.html`. Each square represents one attempt. Open a row to see the public and hidden pass counts, tool sequence and actual patch. Use [stress](stress.md) to check for regressions beyond the original tests. Pick **Lost** to see any task that the default solved and the selected setup missed in the same round.

```sh
agent-autotune audit credit4 --json
agent-autotune compare history4 direct4 --from baseline --to learned --verify
```

The first command rebuilds the search sequence from the trial ledger, checks the saved source digests and runs the tests again. The second compares separate runs. It requires the same task suite, timeout and number of rounds. A difference can reflect several changes at once. Compare the **Manual** column within a single run to see what the search added over a simple alternative.

Use `agent-autotune demo --all` to regrade all eight comparisons and open them in one offline file. The two 4B results labeled **Partial credit** and **New repositories** use the same editor and search rows. Click the scores above the bars to switch between the two.

## Run your model

Install [Ollama](https://ollama.com/) and [OpenCode](https://opencode.ai/). Start the local Ollama service with enough context for your agent. The published runs used 16,384 tokens. Skip OpenCode for `--agent ollama`.

```sh
ollama pull qwen3:4b-instruct
agent-autotune doctor
agent-autotune canary
agent-autotune evolve --recipe credit4 --budget 60m --keep-edits --out trial-a
```

`doctor` checks both programs. `canary` tests the installed OpenCode client against a scripted local provider. The model is only needed for `evolve`. A recipe copies the runner, task suite, model name and limits from a recording. Search and validation start from scratch. Use `--model` to substitute another installed model or `--suite` for your own tasks. Use `--opencode` for a binary outside PATH or `--host` for another loopback Ollama port.

| Runner | Default | Manual | Search space |
| --- | --- | --- | --- |
| `opencode` | Build | Short instructions for reading, editing and testing | Prompt changes and a one-file MCP editing tool |
| `ollama` | Return the full file | Match and replace a unique substring | Constrained JSON edits, instructions and retry order |
| `auto` | Build | Direct literal replacement | OpenCode or direct structured edits, including retries |

With `--text`, the `auto` runner can try fenced JavaScript or a literal block when a JSON edit is rejected or breaks the module on search. `auto` may choose different editors for small and large files. The cut point must improve the search pass count. [How search works](search.md)

The time budget applies to this invocation. If the process reaches it mid-trial, that attempt is discarded. A per-trial timeout is a recorded miss. To continue, repeat your command with `--resume` and the same output directory. Keep `--keep-edits` on every invocation if you want a complete audit. If the machine loses power, check that the PID in `run.lock` has stopped before moving the stale lock aside.

## Revisit a search

If all policies score zero, the ordinary ranking prefers fewer timeouts and lower cost. That can favor an editor which never changed the file. `--partial-credit` gives a changed file the fraction of tests it passed. A no-op scores zero. The fallback applies only when no policy solved any search task. Validation still requires all tests to pass.

To compare selection rules on exactly the same search attempts, keep the first directory and supply it to a new run.

```sh
agent-autotune evolve --recipe text4 --budget 60m --out ordinary --keep-edits
agent-autotune evolve --recipe credit4 --budget 60m --out credit --reuse-search ordinary --keep-edits
agent-autotune compare ordinary credit --verify
```

Reuse requires matching versions, model digest, platform, suite and trial settings. The runner grades the first run’s saved search edits again and stores the digest of those rows. It discards the old selection and runs all three validation arms again. If you need to resume the second command, replace `--reuse-search ordinary` with `--resume`.

## Retest on new repositories

Keep the same four search tasks and replace the validation set. The bundled `fresh` suite uses six repositories outside the history and runner suites. The following command continues from the local `credit` run above.

```sh
agent-autotune evolve --recipe fresh4 --reuse-search credit --prior-suite runner --budget 45m --keep-edits --out retest
agent-autotune stress retest
agent-autotune gate retest --against credit
```

`--prior-suite` identifies the old suite. Set `--suite` to override the new suite supplied by the recipe. Both suites must have identical search tasks, including the issue and every case. The validation set cannot reuse a task ID, family, repository, original file digest or fix commit from the prior suite. The selector and model settings stay fixed. The runner verifies search edits against the old suite, replays the same choice and reruns all three arms. On resume, omit `--reuse-search` and `--prior-suite`.

The paired gate verifies both directories. It checks the model, setup, exact search results, selected editor and separation of the two validation sets. Both runs must qualify independently. A failure on the selected editor's extra checks also blocks adoption. The paired gate automatically loads extra checks on built-in suites. For custom suites use `--suite NEW --prior-suite OLD` and run `stress` separately with the original Git repositories. A custom report without extra checks says `Original tests only`.

To inspect the published example use `agent-autotune gate fresh4 --against credit4`. This returns 2. Recordings cannot authorize changes to your project.

## Read a local run

| File | Contents |
| --- | --- |
| `manifest.json` | Task and model digests, client version, rounds and limits |
| `trials.jsonl` | Append-only trial results in execution order |
| `selection.json` | Search lineage and selected policy, written before validation |
| `edits/<hash>.txt` | Final changed files if you enabled `--keep-edits` |
| `report.json` | Portable trial ledger with recalculated comparisons |
| `report.html` | Standalone page with filters, traces and optional source diffs |

```sh
agent-autotune audit trial-a --out rechecked
agent-autotune gate trial-a --verify
```

Use `--suite my-suite.json` with custom cases. The default JSON ledger leaves out prompts, tool arguments, model text and module contents. It retains task names, model metadata, traces, hashes and scores. A suite includes your original source and tests. Saved edits and HTML reports with diffs can contain proprietary code. Review them before sharing.

`gate` returns 0 for a qualifying local run from this release and 2 for a hold. Packaged recordings always return 2. `--verify` also regrades the files. `audit` and `evolve` return 3 for a partial run. Usage and verification errors return 1.

## Try a new repair

Only a qualifying local run can drive `fix`. From the repository root, try the included [parser](../examples/repair/duration.js) and [cases](../examples/repair/tests.json).

```sh
agent-autotune fix trial-a --file examples/repair/duration.js --cases examples/repair/tests.json --out duration.diff
git apply --check duration.diff
```

Use a module path relative to `--project` with forward slashes and no leading `./`. The cases path is relative to the shell. The model sees the issue, current source and public examples. It never gets the hidden inputs. A failed repair returns 2 and writes no patch. A passing one produces a unified diff. Review it and run the project's own tests before merging. `fix` leaves the source file alone.

## Connect an MCP client

Start the CLI as a stdio server. A minimal local client configuration for OpenCode is below. Replace the example paths with absolute paths on the machine running the server.

```json
{
  "mcp": {
    "autotune": {
      "type": "local",
      "command": ["agent-autotune", "mcp", "/work/trial-a"]
    }
  }
}
```

This exposes `comparison`. Append `--project /work/app --file src/duration.js --cases /work/cases.json` as separate command arguments to expose `propose_patch` for a qualifying run. Both tools take an empty object. The caller cannot select another path, set the provider or apply a patch. For Windows clients that require an executable, use `node` and the absolute path to `bin/agent-autotune.js` instead of the npm command shim.

## Check a change in CI

Keep your two output directories and the task suite in a trusted build artifact. The comparison reads them locally and regrades both sides. It fails on a lost pass or execution error. Use `gate` instead if the decision is whether to adopt a policy.

```yaml
- uses: sqa2022/agent-autotune@v0.3.0
  with:
    mode: compare
    before: artifacts/stable
    run: artifacts/candidate
    suite: tasks.json
```

Omit `suite` for the bundled cases. Use `stress` for extra checks on the bundled suites. Other modes are `audit` for evidence checks, `gate` for a deployment decision and `canary` for client compatibility. The default canary installs OpenCode 1.19.6 on Linux x64. Supply `opencode-bin` for a local binary.

For a policy retest, set `mode: gate`, `run: artifacts/retest` and `before: artifacts/initial`. Use `suite` and `prior-suite` for the respective custom suite files. The Action verifies both runs before checking whether the original improvement carried over.

## Older prompt comparisons

The `check`, `tune`, `apply` and `undo` commands operate on the [original task packs](method.md). Use them to test a small OpenCode agent configuration. `apply` previews the change until you pass `--write`. It does not accept an `evolve` result. See the [recorded prompt experiments](runs.md) for the measured trade-offs.
