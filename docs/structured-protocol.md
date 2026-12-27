# Structured editing follow-up

The first OpenCode search produced repeated tool errors and timeouts. This second experiment isolates the edit channel. Its rules were set after observing search trials and before looking at the historical validation results.

Run Qwen3 4B Instruct through Ollama's local structured output interface. The direct runner already has a whole-file baseline and a manual literal substitution recipe. Compare them with a learned policy. Use the original four search and ten validation modules, two rounds, 60 seconds and up to three calls per trial for every arm. Rotate arm order. Use matching round seeds. Score the complete file after applying the proposed change. The model can retry a failed public test but never receives private cases or their outcomes.

Use the search set to estimate which edit formats are complementary. A policy may switch formats after a rejected patch or a public failure. A passing public result stops the trial, including when it will fail hidden tests. Search may use all search-case scores, while the deployed policy can only observe rejection, public behavior and file size. Freeze selection before validation.

Report this comparison separately. It tests a different runner and its own controls. The original OpenCode trial outcomes remain in their own ledgers. Direct and OpenCode timings are not paired measurements. Use the same acceptance rule and family-level sign test as the [primary protocol](protocol.md).

## Second model

The first nine OpenCode search trials with Qwen2.5 Coder 7B ended without tool calls. Before scoring its validation set, we added a replication with this model. Use the same direct protocol, three steps, 60 seconds per trial and the same suite. Keep the 4B and 7B comparisons separate. Report which setups make an edit as well as which pass. Neither model is selected based on the outcome.
