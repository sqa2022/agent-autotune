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

## Retry explorer

Run `npm run page` to build a self-contained `retries.html` from the public sample. Choose another destination with `npm run page -- preview.html`. The builder requires a new file. The page and CLI share the parser and scoring functions in `src/retry-analysis.js`.

Run `node --test test/retry.test.js` for the replay and guard checks. Python 3 enables parity checks for the standard-library example. For browser changes, install `playwright-core@1.66.1` with `--no-save --package-lock=false` and run `node scripts/check-page.js` with Chrome installed. Set `BROWSER_CHANNEL=msedge` for Edge. The script tests the page offline at four viewport widths. Set `RETRY_SCREENSHOT=docs/retries.png` to refresh the README image.

Please use invented task IDs and synthetic feedback for bug reports. The share button copies aggregate counts for local logs.

## New cases

See [Build a suite from Git history](docs/cases.md) for the historical editor benchmark. Use the original Git commit and verify the license before proposing a new snapshot. Keep personal paths, model messages and private source files out of submissions.

For the older task packs and streaming tests, follow these conventions.

- Give a coding task a reproducible failure, at least one edge case that fails a plausible partial repair, and a reference solution under `test/`. Validate the pack before running a model.
- For a streaming bug, keep the smallest event sequence that reproduces it. Replace any real messages and arguments with synthetic values.
- For a tuning profile, identify the changed field and show how to verify it in the provider request. Keep search and validation families separate.

Preserve published recordings. Add a dated run when a tool or profile changes. Inspect model names, task IDs and metadata before sharing. Please omit personal configuration, API keys and raw session transcripts.

Contributions are distributed under the [repository license](LICENSE).
