# How a policy is chosen

The decision has two parts. Search proposes edit formats, instructions and retry orders from the failures it observes. Validation measures one frozen policy on separate tasks. No model weights change.

## Search

1. Run the default once on every search task. Record rejected tools, missing edits, parse failures, public failures, private regressions, timeouts, tokens and elapsed time.
2. Generate up to `--width` proposals from the highest-ranked parent. A text mismatch suggests numbered ranges. A broken module can lead to a full-file edit or a syntax check in the instructions. A hidden failure after a public pass can add a request to preserve unrelated behavior. The proposer gets counts and file sizes. It cannot copy test values or reference code into a prompt.
3. Grade each proposed policy on every search task. Rank by most passes, fewest timeouts, then least reported usage and least total time. Skip usage as a tiebreaker when any contender lacks it.
4. With structured output, try a sequence of editors. For each proposed first action, find the search tasks that still have a rejected edit or failing public example. Rank the remaining formats on that subset. Stop at three distinct formats. Score the actual retries, including the model's response to feedback. A public pass stops retries even if it fails a hidden case.
5. Compare the best single policy against a split by source size. Require at least two search cases on each side. Keep a split only if it solves more tasks than the best unsplit policy. No task identifier or repository name goes into this decision.

`auto` starts the first generation with a literal edit, numbered lines and a full file, up to the width limit. The native OpenCode default remains eligible. In `opencode` mode, proposed edit tools use the same public checker through MCP. In `ollama` mode, the model returns a JSON edit to the runner directly. Each generated change is applied to the original file.

The optional [partial-credit rule](sparse-protocol.md) changes the final choice if every candidate has zero full solves. It leaves the proposal sequence unchanged. The [text experiment](format-protocol.md) adds a fenced code block and a plain search-and-replace edit after a formatting failure.

The [planner](../src/evolution.js) writes `selection.json` before starting validation. Resuming reconstructs the schedule and policy from the existing rows. A mismatch stops the run. Replaying a report also recomputes the selection and ignores a stored summary.

## Validation

All three setups see the same issue, starting file and public examples. A new workspace or request is used for every attempt. The first arm rotates by task and repetition. Structured requests match the seed by round and step. OpenCode uses the client's own sampling behavior. The default may win search. In that case the third arm repeats it to measure variation.

A pass requires a changed file, evidence of an edit, no execution failure and all public and hidden checks passing. A deadline miss stays a miss even if the last saved file happens to pass. Tokens are the counts returned for completed model calls. An interrupted stream may contribute no usage. Time per pass includes the time spent on misses. Search cost is separate.

For each task and round we count one of four outcomes. Both pass, only the default passes, only the selected policy passes, or neither passes. A second comparison uses the manual control. For each family sum the net gains across its tasks and rounds. The [exact two-sided sign test](../src/comparison.js) uses the number of positive and negative families and drops ties. A dash means there were no discordant families or the run was incomplete. The displayed p-values are unadjusted. Public historical fixes could have appeared in model training data.

## When the gate opens

Require a completed comparison with a changed policy, at least two rounds and three validation families. Reject a run with client, provider, observation or dispatch errors. Block any lost baseline pass, any increase in timeouts or fewer passes than the manual reference. Then require one of the following.

- Recover passes in at least two validation families.
- Both the baseline and selected policy pass every validation attempt. The selected policy uses at least 15% fewer reported tokens and at most 10% more time.

These are local adoption criteria. Read the gain, its family count and the manual comparison alongside the decision. A change can pass the gate on a small suite with considerable uncertainty. The bundled recordings can only be inspected.

## Confirm a result on another suite

A good score can depend on which repositories you chose. Reuse only the search rows, reserve different validation repositories, and run all arms again. Keep the result of each comparison separate. [The transfer check](guide.md#retest-on-new-repositories) compares both sets of evidence and lists any passing tasks the policy lost.

## What audit checks

`audit` verifies the task split, order, model and suite identifiers in the manifest, the edit hashes and the internal consistency of each trial. It reruns both test groups on every final file. It cannot recreate the original sampling, attest to a remote machine or infer unreported token usage. Use your own trusted trial directories for CI.

The [primary study](protocol.md), [structured follow-up](structured-protocol.md) and [runner comparison](runner-protocol.md) document the settings used in each experiment.
