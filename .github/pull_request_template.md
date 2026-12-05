<!--
Title: type(scope): summary [ANY-<n>]   e.g.  fix(sftp): retry uploads after connection reset [ANY-12]
-->

## What and why

<!-- One short paragraph: the user-visible change and the reason for it. Link the issue. -->

Closes ANY-<n>

## Acceptance criteria

| #   | Criterion (from the issue) | Implemented in | Proved by test |
| --- | -------------------------- | -------------- | -------------- |
| 1   |                            |                |                |

## Notable decisions

<!-- Choices a reviewer might question, and why. "None" is fine. -->

## Changed test expectations

<!-- Any existing assertion you changed, and why the issue makes the old expectation wrong. "None" is expected. -->

## Disputed review findings

<!-- Only when answering a review: findings you believe are wrong, with evidence (file:line). -->

## Verification

- [ ] `pnpm check`
- [ ] `pnpm check:rust` (if Rust changed)
- [ ] `pnpm test:coverage && pnpm coverage:diff`: changed-line coverage ≥ 90%
- [ ] Mutation tests on changed lines (Stryker / cargo-mutants)
