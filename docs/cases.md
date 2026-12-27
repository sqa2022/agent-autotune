# Build a suite from Git history

Pick fixes where you can describe the bug through inputs and outputs. A parser, a path helper or a data transformation usually works well. The current grader calls one synchronous JavaScript export. It does not install dependencies or run the repository's test suite.

## Rebuild the three public suites

In a source checkout, run `npm ci --ignore-scripts`. The following command fetches each public commit and its parent into a bare repository, rebuilds all three suites, and checks them byte for byte. It also grades the original and fixed files, including the extra checks on each validation repair.

```sh
node scripts/rebuild.js --fetch
```

For an offline rebuild, supply the parent directory of local repositories with `node scripts/rebuild.js --project /work/repos`. Each subdirectory must match the `repo` field in the revision lists. Existing repositories must already contain both commits.

## Add your own fixes

```sh
agent-autotune mine --project /work/my-app --json
```

Look for commits that change a single function. Choose a few examples that fail on the parent, plus ordinary cases that the parent already handles correctly. You only need the argument lists. The fixed version supplies the expected answers.

Here is one entry from [the history suite](../examples/revisions.json). A spec is an array of entries.

```json
{
  "id": "has-flag",
  "repo": "has-flag",
  "family": "has-flag",
  "repository": "sindresorhus/has-flag",
  "fix": "7e8ea8fbf135336ef174e658a9676e8e3ab467be",
  "path": "index.js",
  "entry": "commonjs",
  "split": "search",
  "issue": "Resolve a bare single-letter flag as a short option only and a bare long name as a double-dash option only. Preserve explicit prefixes and the end-of-options marker.",
  "visible": [["v", ["--v"]]],
  "hidden": [
    ["color", ["-color"]],
    ["-all", ["-all"]],
    ["x", ["-x"]],
    ["verbose", ["--verbose"]],
    ["help", ["--", "--help"]],
    ["--test", ["--test"]],
    ["u", ["-u", "--", "-k"]]
  ]
}
```

- **Paths.** `repo` is relative to `--project` and defaults to the project itself. `path` is relative to the Git root. Use forward slashes. `fix` is a commit ID. The starting file comes from its first parent.
- **Exports.** Set `entry` to `default`, an ES export name, `commonjs` for a function assigned to `module.exports` or `commonjs.name` for a named CommonJS function. For relative ES imports, list the required unchanged files in `context`. The environment has no Node APIs or package resolution.
- **Inputs.** Both arguments and return values must be JSON data. Use synchronous functions. Each call gets a fresh QuickJS heap. The module size limit is 64 KiB. For each call the VM allows 12 MiB of memory, 256 KiB of stack and a 150 ms interrupt deadline.
- **Case quality.** At least one public case and one hidden case must expose the bug. Another hidden case must pass on the parent to check for regressions. Inputs cannot repeat. The fixed revision must produce the same answer twice.
- **Split.** Use `search` to develop the policy and `validation` to measure it. A family, starting file digest, commit or supplied repository name cannot occur on both sides. Set `family` to a common name when several fixes exercise the same underlying behavior. For a private single-repository study, omit `repository` and split by independent components. For cross-repository claims, include every repository name.

```sh
agent-autotune capture spec.json --project /work/repos --out cases.json
agent-autotune evolve --suite cases.json --model qwen3:4b-instruct --budget 60m --keep-edits --out my-run
agent-autotune audit my-run --suite cases.json
```

A valid suite has 2–120 tasks and both splits. The adoption rule needs at least three independent validation families. More holdouts make the comparison more informative. Each new design choice based on a holdout spends some of its independence. Keep a separate suite for the next claim.

## What leaves the repository

Capture reads Git objects and saves the old file, unchanged context, inputs, expected answers and revision identifiers. It omits the fixed file. Only the issue, original source, allowed context and public examples are available to the model. Review source, licensing and test data before sharing a suite. A recording can reproduce the scores for those inputs. It cannot prove that a patch is correct for every input.
