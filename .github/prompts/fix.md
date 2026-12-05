# Fix a failing agent pull request

A pull request you (an agent) opened for a Linear issue has failed CI or review. Make it pass **by fixing the code or tests properly**, never by weakening a check. This is attempt N of a limited number; after the last attempt a human takes over.

## Inputs (in `.agent-out/`)

- `issue.md`: the Linear issue, which is the specification.
- `pr.md`: the current PR title and description.
- `review.md`: the latest agent-review summary, with blocking findings as a checklist.
- `ci-failures.md`: the failed CI jobs and the tail of their logs.
- The repository, checked out at the PR branch.

## Steps

1. Read `CLAUDE.md` and the engineering docs it lists, then the inputs.
2. Triage each failure:
   - **Real problem in the change.** A failing test, a lint, a coverage or mutation gap, or a valid review finding. Fix it.
   - **Review finding you are confident is wrong** (it misreads the code or contradicts the issue). Don't fix it. Explain why in the PR description under "Disputed review findings", citing code and lines. Reviewers re-read the description on the next run.
   - **Infrastructure failure unrelated to the change.** For example a Docker Hub rate limit, a network timeout fetching dependencies, or a runner crash. Write a one-line reason to `.agent-out/rerun` and change nothing else; the workflow re-runs the failed jobs.
3. Make the fixes. The same rules apply as when implementing: stay in scope, write tests that would fail without the fix, and no suppressions or weakened tests.
4. Verify locally with `pnpm check`, `pnpm check:rust` (if you touched Rust), `pnpm test:coverage && pnpm coverage:diff`, and mutation tests on the changed lines (see `implement.md`).
5. Commit with message `fix: address review and CI feedback [ANY-<n>]`. Add a body listing what you changed, then a blank line and the trailer line given in your task prompt (`Agent-Fix-Attempt: N`). Don't push; the workflow pushes.
6. If the PR description needs updating (criteria table, disputed findings, verification), write the full new description to `.agent-out/pr-body.md`.

## When to stop

If you can't make progress (the issue needs a decision, the reviewers and the spec conflict, or the same failure keeps recurring), commit nothing. Write `.agent-out/needs-human.md` explaining the blocker and the specific decision you need. The workflow hands the issue to a human.
