# Choosing an edit interface

We observed repeated text mismatches on the first set of OpenCode tasks. This follow-up asks whether selecting the interface on search data helps a developer facing that problem. The original comparison and the direct comparison keep their own settings.

The [runner suite](../examples/runner.json) uses the same four search repositories as [history](protocol.md). Its eight validation repositories are new to all three comparisons. No trial of any model was used to choose the eight. The SHA-256 of the compact suite is `b912133e03626c7cb25ffa6b0cf40fb13d2ed3d942f7dee0c34f388ece084d14`. Both revisions have been checked against the specified inputs. These cases cover pure JavaScript exports using JSON arguments.

Use Qwen3 4B Instruct, local Ollama, OpenCode 1.19.6, four steps and 45 seconds per attempt. Limit the search to two generations after the default, with up to three proposals per generation. Use two validation rounds. Rotate the order by task and round. Score each final file in a new QuickJS context per test.

| Setup | Behavior |
| --- | --- |
| Default | OpenCode Build with native editing and a public test tool |
| Manual | Direct structured output with one literal substitution per attempt, retried on public failures |
| Learned | Select native editing or structured edits from the search results |

Test a literal change, a numbered range and a complete file in the first generation. The second can retry with a complementary format after a rejected change or failed public test. Try a single file size split only if it adds a search pass. Freeze the rule before validation. All arms start with the same issue, public examples and source file. Direct generation receives the source in its first request. OpenCode can read it with a tool. The comparison measures the whole interface, including that difference.

Use the [same decision rule](protocol.md) and show both reference comparisons. A gain over OpenCode alone cannot establish a gain over a static structured editor. Report failures, ties and total search cost alongside wins. Treat each repository as one observation in the sign test.
