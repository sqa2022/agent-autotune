# How many retries should a repair loop get?

This follow-up measures the price of stopping early. A retry can rescue a failed task. A policy that saves tokens by abandoning most of those rescues is a bad default.

## Split and unit

Use the seven paired HumanEval and MBPP Sanitized files from [Johin Johny Arimbur's iterative code repair experiments](https://github.com/Johin2/iterative-code-repair/tree/d290a6b78389cec4f45ef3d557d41d44a3494dd9/results). Use only the main runs, including the two Vertex files. The train split contains 164 HumanEval problems per model. Test on the 257 MBPP problems per model. The authors' published aggregate pass rates are known. The choices below use the individual HumanEval logs only. Drop any incomplete API trace or trace missing token counts and report exclusions.

One observation is a model on one problem. Report the pooled trade-off and each model separately. The same problem appears for several models. Treat model rows as paired observations on those problems, not independent samples.

## Frozen rule

1. Keep the first request. A **rescue** is a trace that passed after at least one failed attempt. Its loss is the cost of stopping before that pass. Require at least **90% of rescues** on the training split. Also publish 95%, 98% and 100% as sensitivity checks.
2. Compare fixed attempt limits with rules that also stop on a run of identical failure types or identical nonempty feedback. For feedback, normalize CRLF and replace Python traceback file names and line numbers with `File`. Keep the assertion and exception text when testing equality. Store only the resulting equality bit. A change in feedback resets the count.
3. Enumerate attempt caps 1 through 4 or unlimited, streaks of 2 through 4 failures and earliest stopping steps from the streak length through 4. A streak must be able to fire before its cap. Keep the rule that saves the most reported tokens among those meeting the retention target. Break ties by fewer lost rescues, then prefer a fixed cap. No model name, problem ID, expected answer, future error or final outcome can enter a live decision.
4. On HumanEval, 119 of 1,148 traces succeeded after a retry. The 90% rule stops on the third consecutive identical feedback message with no extra cap. It would have lost 10 rescues and skipped 27.04% of retry tokens. The 95% rule caps at four attempts. The 98% rule stops from the fourth attempt on two identical feedback messages. The 100% rule never shortens a run.

## Test and decision

Freeze the four choices and replay MBPP once. Show all fixed limits, including keeping the original five attempts. The primary target is **at least 90% of rescues retained and at least 20% of retry tokens avoided** on MBPP. Also report absolute successes, lost problems and savings as a share of **all** tokens. If a fixed limit trades better on the test split, report that too. Do not change a rule based on the test split.

Count tokens only for requests after the stopping point using the provider's recorded `total_tokens`. The previous requests still count in full. Do not impute tokens, money or elapsed time. A stop discards the current failed attempt and cannot create a new pass. The result is an offline replay of shorter prefixes, conditional on the recorded environments and feedback. It does not predict the effect of changing the model or prompts.

The earlier JavaScript trials motivated this analysis. They are a separate exploratory check and do not enter either Python split.
