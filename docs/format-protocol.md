# Learning when to drop JSON

During the first runner search, several generated files failed to load. A whole-file edit contained literal backslash-n sequences between statements. A numbered patch copied the line labels into the source. This follow-up was specified from those search files, before reading any validation outcome on the eight new repositories.

Repeat the [runner comparison](runner-protocol.md) in a separate directory with `--text`. Keep the same Qwen3 4B Instruct model, 45 seconds, four steps, width three, two generations after the default and two rounds of validation. Rerun all controls. Do not reuse the outcomes from the first experiment.

Allow the second generation to propose a complete source file in a fenced code block and a literal search-and-replace block in plain text. Activate those proposals only when structured generation on the search split produced a broken module or a rejected edit. Dedicate any remaining slots to the original proposals. Evaluate both new formats through the ordinary patch checker. Rank all candidates on search only. Freeze the choice before grading the held-out tasks.

Report this as a follow-up. Compare the selected policy to both OpenCode Build and the fixed structured substitution. Retain the same adoption rule, units of analysis and cost accounting. The result cannot distinguish the effects of a prompt change from those of an output format change. The two runner comparisons reuse validation tasks and are not independent replications.
