# When search has no complete solutions

The 4B text search had no fully passing files. Its token tiebreaker picked a literal edit that never applied on any search task. This experiment asks if partial credit for changed files is a better fallback. The policy compares previously measured search rows under a new selection rule.

Keep the 28 search attempts from the [text experiment](format-protocol.md) fixed. The model, engine, tasks, proposal order, file hashes, limits and trial identities must match. Ignore its selected policy and all validation results. For a candidate, average the fraction of tests passed on each changed, successfully loaded file over all search tasks. Give zero to unchanged files, rejected calls, timeouts, and modules that do not load. Use that score only when **all** candidates have zero solves. Break a remaining tie with the original ranking. Select a single policy in this case. When any candidate solves a task, the original selection procedure still applies.

Repeat the entire three-arm validation on the same eight repositories with the original 45-second deadline, four steps and two rounds. Keep the controls, release criteria and exact sign test. The new run must perform all 48 validation trials from scratch. Show the 28 reused attempts as historical cost and count them only once when reporting total model calls or attempts across studies.

This is an exploratory comparison. We had seen earlier outcomes on this suite while developing the fallback. The validation scores do not enter the selector. Reuse of repositories limits the generalization claim. Keep the separate regression checks visible even if the policy qualifies under the original decision rule.
