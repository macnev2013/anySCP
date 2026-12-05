# Review rubric

Every PR is reviewed by three independent agents (`.github/workflows/agent-review.yml`), each with one mandate. Their verdicts are combined into the required **`agent-review`** check. Humans reviewing a PR use the same rubric.

| Reviewer    | Mandate                                                                                                                                | Prompt                                  |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| correctness | Does the code do what the issue asks, and nothing that breaks or endangers the user? Logic, edge cases, errors, concurrency, security. | `.github/prompts/review-correctness.md` |
| tests       | Would the tests catch a bug in this change? Covers `TEST-*` rules, mocking and assertion quality, and missing cases.                   | `.github/prompts/review-tests.md`       |
| standards   | Does it fit the codebase? Covers `STD-*` rules, architecture, duplication, scope, naming and docs.                                     | `.github/prompts/review-standards.md`   |

## Severity

A finding is **blocking** only if at least one of these is true:

1. It is a bug: wrong result, crash, hang, data loss, race, or resource leak on a reachable path.
2. It is a security or privacy problem (`STD-SEC-*`, STD-RS-8).
3. An acceptance criterion of the issue is unmet or untested (TEST-1).
4. A test cannot fail for the bug it claims to cover (TEST-3, TEST-5), or a test was weakened (TEST-8).
5. It breaks an explicit `STD-*` rule in a way the reviewer can point to with file and line.
6. It is out of scope for the issue (STD-GEN-1).

Everything else is a **suggestion**: style preferences, alternative designs that are not clearly better, and naming nits that do not mislead. Suggestions never block.

**A blocking finding must** cite a rule ID or criterion number, name the file and line, explain the concrete failure (input → wrong outcome), and state the fix. A finding without a concrete failure is not blocking.

## Guardrails (human-only)

Changes to these paths need an approving review from a maintainer on the latest commit. The `guardrails` check enforces this, and such PRs never auto-merge: `.github/`, `.claude/`, `CLAUDE.md`, `docs/engineering/`, `scripts/`, ESLint/Prettier/Vitest/Stryker/TS configs, `package.json` and lockfiles, `src-tauri/Cargo.toml` and `Cargo.lock`, clippy/rustfmt/nextest configs, `src-tauri/capabilities/`, `src-tauri/tauri.conf.json`, and test infrastructure under `tests/` (E2E specs excepted). The list itself lives in `scripts/ci/guardrails.mjs`.

## Merge policy

A PR merges (squash, auto-merge) when all of `ci-ok`, `agent-review` and `guardrails` are green and the branch is up to date with `main`. Agent PRs enable auto-merge on creation. A human can always block by requesting changes or closing the PR.
