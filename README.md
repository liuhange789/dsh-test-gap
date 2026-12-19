# dsh-test-gap

**Find the functions you changed that nobody tested — then scaffold the test in one step.**

You changed 3 functions, tests are green, and you wonder: which of these paths has never actually been exercised? Test Gap compares against a base ref, looks at the changed functions, checks whether any test file mentions them (or your coverage output covers them), and writes skeleton tests for the gaps.

- **No config, no API key.** Pure local analysis, offline.
- **Scoped to your change.** `base`, `staged`, or a single `path`.
- **Never touches source.** Generated tests go to `tests/generated/`; `test_gap_run` runs only those files.

## Install

```bash
dsh plugin --profile web add dsh-test-gap
```

## Tools

| Tool | Input | What it does |
| --- | --- | --- |
| `test_gap_scan` | `base?`, `staged?`, `path?` | Lists changed functions with ✅ (test file or coverage mentions it) / ❌ missing |
| `test_gap_generate` | `functions?[]`, `framework?`, `write?` | Writes skeleton tests to `tests/generated/` (node:test / vitest / jest); `write:false` previews |
| `test_gap_run` | `files?[]` | Runs only `tests/generated/*.test.js` with `node --test` |

## Commands

```
/test-gap
/test-gap scan origin/main
/test-gap generate mul
/test-gap run
```

## How "has a test" is decided

1. Any `*.test.*` / `*.spec.*` file under the project mentions the function name (word boundary), or
2. `coverage/coverage-final.json` / `coverage/lcov.info` mentions the file and function.

If no test framework is configured, `test_gap_generate` still returns the `node:test` template so you can copy it.

## Safety

- Source files are never modified.
- Existing generated tests get a `.bak` before being rewritten.
- Zero dependencies, no network, no telemetry.

If Test Gap caught a regression before your users did, ⭐ [github.com/liuhange789/dsh-test-gap](https://github.com/liuhange789/dsh-test-gap)

MIT © liuhange