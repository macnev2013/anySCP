# Testing standards

Tests are the main evidence that a change is correct. In an agent-driven codebase they are also the main thing an agent is tempted to fake, so these rules target that directly.

## What CI measures

| Gate                  | Bar                                                                                  | Tool                                                               |
| --------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Changed-line coverage | ≥ 90% of executable lines added or modified                                          | `scripts/ci/diff-coverage.mjs` over Vitest v8 and `cargo llvm-cov` |
| Mutation testing      | Frontend: score ≥ 85% on changed lines. Rust: no missed mutants in changed functions | Stryker, cargo-mutants `--in-diff`                                 |
| Speed                 | 2 s per frontend test; 15 s per Rust test (killed after)                             | `vitest.config.ts`, `src-tauri/.config/nextest.toml`               |
| Flakiness             | Changed test files pass 5 times in shuffled order                                    | CI `frontend-flake`                                                |
| Anti-cheat            | No removed tests or assertions, skips, weak matchers or `#[ignore]`                  | `scripts/ci/guards.mjs`                                            |
| Global floor          | Overall frontend coverage never drops below the ratchet                              | `vitest.config.ts` thresholds                                      |

## Rules

- **TEST-1 Every acceptance criterion has a test** that fails without the change. Name the test after the behaviour (`"keeps the last three octal digits when pasting 0755"`), not the function.
- **TEST-2 Cover the edges the issue implies:** empty input, a single element, the limit and one past it, errors and timeouts from the remote side, cancellation midway, and Unicode or very long names where names are involved.
- **TEST-3 Assert exact outcomes.** Use `toBe`, `toEqual`, `toStrictEqual`, `toHaveBeenCalledWith(...)` and `toHaveBeenCalledTimes(n)` in TypeScript, and `assert_eq!` or `assert_matches!` on the actual value in Rust. `toBeTruthy`, `toBeDefined`, bare `toHaveBeenCalled()`, `expect.anything()`, `assert!(x.is_ok())` and `assert!(true)` are rejected **(CI)**.
- **TEST-4 Test behaviour through public seams.** Call the exported function, the store action, or render the component and interact as a user would (Testing Library queries by role and label). Don't assert on private state, CSS class names or call order of internals.
- **TEST-5 Don't mock the thing under test.** Mock only the boundary: Tauri `invoke` and events, timers, the clock, the filesystem or network in Rust. A test whose mocks encode the implementation passes whatever the code does, and reviewers reject it.
- **TEST-6 Hermetic and fast.** No real network, no sleeping, no dependence on test order, machine time zone or locale. Use fake timers (`vi.useFakeTimers()`) or tokio's paused clock, and a `tempfile` directory for Rust file I/O.
- **TEST-7 One reason to fail.** Each test checks one behaviour. Table-driven tests (`it.each`, loops over cases in Rust) are encouraged for variations of one behaviour.
- **TEST-8 Never weaken a test to pass.** Don't skip, delete, loosen a matcher, widen a tolerance, raise a timeout or update a snapshot just to go green **(CI for most of these)**. If an expectation is genuinely obsolete because the issue changes the behaviour, change it and say so in the PR description.
- **TEST-9 Fix bugs test-first.** For a bug, first write a test that reproduces it and fails, then fix the code. The PR description names the test.
- **TEST-10 Right layer.** Pure logic is unit tested in `src/lib` or Rust modules. Components use component tests with mocked IPC. Real SSH/SFTP/S3 behaviour goes in the Docker E2E suite (`tests/e2e`, see `make e2e`). Don't put slow I/O in unit tests.

## Where tests live

- TypeScript: next to the code (`x.ts` → `x.test.ts`), or in a sibling `__tests__/` folder for component suites with shared fixtures.
- Rust: in a `#[cfg(test)] mod tests` at the bottom of the module.
- E2E: `tests/e2e/specs/*.ts` (WebdriverIO against the real app and real SSH, SCP and MinIO containers).
