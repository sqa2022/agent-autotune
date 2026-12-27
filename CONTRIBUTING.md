# Contributing

A useful bug report includes the command, the OpenCode and Ollama versions, the model digest, and the first failing step. Run `agent-autotune canary --json` if the failure involves tool dispatch. A small synthetic case is easier to reproduce than a full session log.

## Local checks

Use Node 22.14 or newer.

```sh
npm ci --ignore-scripts
npm test
npm run check
npm run smoke
```

Set `OPENCODE_BIN` to an absolute executable path to include the four client integration tests. They use a scripted HTTP server bound to loopback and require no API keys or GPU. The CI job uses OpenCode 1.19.6.

## New cases

See [Build a suite from Git history](docs/cases.md) for the historical editor benchmark. Use the original Git commit and verify the license before proposing a new snapshot. Keep personal paths, model messages and private source files out of submissions.

For the older task packs and streaming tests, follow these conventions.

- Give a coding task a reproducible failure, at least one edge case that fails a plausible partial repair, and a reference solution under `test/`. Validate the pack before running a model.
- For a streaming bug, keep the smallest event sequence that reproduces it. Replace any real messages and arguments with synthetic values.
- For a tuning profile, identify the changed field and show how to verify it in the provider request. Keep search and validation families separate.

Preserve published recordings. Add a dated run when a tool or profile changes. Inspect model names, task IDs and metadata before sharing. Please omit personal configuration, API keys and raw session transcripts.

Contributions are distributed under the [repository license](LICENSE).
