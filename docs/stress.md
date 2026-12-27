# Find a regression in a passing patch

The task was to fix capitalization after a digit in `camelcase`. Two distinct patches passed the original checks. Both narrowed Unicode character classes to ASCII. On a different input, the original and fixed modules returned `fooÉclair`. Both generated files returned `foo-éclair`.

Reproduce a generated counterexample offline with Node.js 22.14+.

```sh
agent-autotune demo --recording direct4 --out review
agent-autotune stress direct4
```

The first generated example in the report is `foo-éar`, a mutation of the regression test `foo-bar`. Open the **Extra regression checks** section, then inspect the two `camelcase` rounds. The default and its retest each produced the same file for a given round. Each distinct file failed 3 of 24 extra checks.

## Where the expected values come from

Start with the original argument lists. Vary string casing, letters after separators, whitespace, numbers, booleans and array order. Change one argument at a time. Skip all inputs used in the original trial. Keep an input only when the parent and fixed revisions both return the same value twice. This focuses the extra checks on behavior the patch should preserve.

The [generator](../src/stress.js) tries up to 96 new inputs per validation task and keeps up to 24 agreements. The [bundled cases](../examples/probes.json) cover 515 inputs across the three validation suites. Run `node scripts/rebuild.js --fetch` in a source checkout to rebuild them from Git. The model sees none of these inputs during a trial.

`stress` regrades the saved files first, then checks the passing validation edits. It runs the extra checks once per task and source digest. Repeated attempts count separately in the output so you can locate every affected trial.

| Exit | Meaning |
| --- | --- |
| 0 | Every checked edit retained the tested behavior |
| 1 | Invalid or incomplete evidence |
| 2 | At least one passing edit failed an extra case |
| 3 | No passing validation edits to test |

Use `--json` for the failing input, expected and actual value, trial and source digest. With your own [captured tasks](cases.md), point to the same Git repositories used to build the suite.

```sh
agent-autotune stress my-run --suite cases.json --project /work/repos
```

For named repositories, use the repository name as the subdirectory under `--project`. For a single checkout without `repository` metadata, point `--project` at its Git root. Generated inputs can contain private test data. Keep the output local for private projects.

## Interpreting the result

These checks were developed after inspecting the first passing patches. They are a diagnostic follow-up for the original suites. The six [fresh repositories](fresh-protocol.md) had their 122 extra cases fixed before any model attempt. The original scores, selected policies and adoption decisions remain intact. Agreement between revisions gives evidence of preserved behavior on specific inputs. It can also preserve an unrelated bug. Inspect the counterexample before deciding whether the behavior matters for your project.

In CI, run `gate RUN --verify` and `stress RUN` as separate steps. The gate checks the adoption criteria. The stress test can still reject a change that passed them.
