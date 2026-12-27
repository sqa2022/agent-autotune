# Changelog

## 0.2.0

- Capture single-file JavaScript repairs from Git history. The three included suites cover 28 repositories.
- Search for an edit format and retry policy on failed examples. Repeat validation on new repositories without repeating the search.
- Regrade saved files in QuickJS, compare paired outcomes and check for regressions on inputs shared by the old and fixed revisions.
- Export public tasks as JSONL and score another harness locally or in GitHub Actions.
- Inspect eight recorded comparisons in one offline HTML file. Filter losses, see tool calls and open the patch that produced a score.
- Return a tested diff from a qualifying local run through `fix` or a stdio MCP server. A failed repair writes no diff.
- Add audit, grade, compare, stress and gate modes to the GitHub Action. The original client checks and prompt experiments remain available.

## 0.1.0

- Exercise file edits, fragmented parallel calls and compaction with a real OpenCode client and a scripted provider.
- Check whether Ollama returns structured calls and consumes unpredictable tool results.
- Compare a fixed model on isolated JavaScript repairs with separate search and validation families.
- Save resumable trial records, an offline report and a command for repeating a failed task.
- Preview, install and remove a qualified project agent without replacing Build.
- Summarize prompt-cache timing counters from an Ollama log.
- Include two task packs, five recorded comparisons and a GitHub Action for the client checks.
