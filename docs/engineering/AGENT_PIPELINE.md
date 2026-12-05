# Agent pipeline

How a Linear issue becomes a merged pull request with as little human involvement as possible, and where humans stay in control. Tracked in Linear project **AI Development Process**.

```
Linear issue (Todo/Backlog + agent:ready)
  │  agent-dispatch.yml (every 15 min; at most AGENT_MAX_CONCURRENT at once)
  ▼  label → agent:working, state → In Progress
agent-implement.yml ── issue unclear? ──► questions posted on Linear, label agent:needs-human
  │  Claude Code: tests + code, local gates, commits
  ▼  push as the agent GitHub App, open PR (label `agent`, auto-merge on)
┌─────────────────────────── required checks ────────────────────────────┐
│ ci-ok        ci.yml: format, lint, types, unit + Rust tests, changed-  │
│              line coverage ≥ 90%, mutation tests on the diff, flake    │
│              check, anti-cheat guards, workflow lint, PR title, E2E    │
│ agent-review agent-review.yml: correctness, tests and standards        │
│              reviewers → deterministic verdict + one summary comment   │
│ guardrails   guardrails.yml: maintainer approval for guardrail paths;  │
│              a maintainer's "request changes" always blocks            │
└────────────────────────────────────────────────────────────────────────┘
  │ any failure                               │ all green
  ▼                                           ▼
agent-fix.yml (≤ AGENT_MAX_FIX_ATTEMPTS)    squash auto-merge
  │ out of attempts / needs a decision        │
  ▼                                           ▼
agent:needs-human (PR + Linear)             agent-lifecycle.yml → Linear Done
```

## Why it is built this way

- **Gates are code, not prompts.** Anything mechanically checkable is a CI job. The review agents only judge what machines can't.
- **Separation of duties.** The implementer, the three reviewers and the fixer are separate sessions with separate prompts. Reviewers are read-only and read their instructions from the base branch, so a PR can't rewrite its own review.
- **Tests are verified, not trusted.** Changed-line coverage proves the new code runs under test. Mutation testing proves the tests notice when it breaks. Guards catch the shortcuts (skips, deleted tests or assertions, weak matchers, suppressions).
- **Ratchets, not big-bang cleanups.** Existing lint debt sits in `eslint-suppressions.json` and coverage floors in `vitest.config.ts`. Both may only improve.
- **Agents can't move their own goalposts.** Guardrail paths (see `REVIEW.md`) need a maintainer's approval and never auto-merge.
- **Bounded autonomy.** Finite fix attempts, per-job timeouts, and concurrency limits on dispatch. When stuck, an agent asks rather than guesses.

## Community pull requests

PRs from forks (community contributors) go through `community-review.yml` instead, and **never merge automatically**:

1. The same three reviewers review the PR.
2. A report agent writes one comment for the maintainer and the contributor: what the PR does, how it is implemented, every required fix (with code), test gaps, and a merge recommendation.
3. The PR gets the label `community: ready to merge` or `community: changes requested`, and the required `agent-review` status passes or fails accordingly.
4. A maintainer reads the report and merges by hand. The fix agent never pushes to community branches.

The review runs on `pull_request_target` so it has the secrets it needs, which is safe only because the PR's code is never executed: it is checked out as files, its own agent configuration (`.claude/`, `.mcp.json`, `CLAUDE.md`) is deleted, the agents get read-only tools with no shell or network, and their output is scanned for secret values before it is posted. Keep it that way when changing this workflow.

To get the same report for any PR, run _Community review_ manually with the PR number.

## Writing issues agents can implement

Use this template in Linear. The better the acceptance criteria, the fewer round-trips.

```markdown
## Problem

What the user experiences today, and why it matters.

## Acceptance criteria

1. Given …, when …, then … (observable, testable)
2. …

## Out of scope

- …

## Notes (optional)

Pointers: relevant files, protocol details, screenshots, related issues.
```

Then add the label **`agent:ready`**. Good agent issues are small (under 800 changed lines), have observable outcomes, and need no new dependencies or permissions. Issues that need design decisions should be decided first, with the decision written into the issue.

## Operating it

| You want to…                | Do this                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------ |
| Hand an issue to the agents | Label it `agent:ready` (state Todo or Backlog).                                            |
| Start one immediately       | Actions → _Agent implement_ → Run workflow → `ANY-<n>`.                                    |
| Answer an agent's questions | Reply in Linear, edit the issue so the answer is in the spec, then re-label `agent:ready`. |
| Stop an agent PR            | Request changes on it (blocks merge via `guardrails`), or close it.                        |
| Take over an agent PR       | Add the label `agent:needs-human`; the fixer leaves it alone.                              |
| Ask for a one-off change    | Comment `@claude …` on the PR or issue.                                                    |
| Pause everything            | Set the repository variable `AGENT_ENABLED` to `false`.                                    |

> **Never disable or loosen the `main` ruleset while agent PRs are open.** Every agent PR has auto-merge enabled; the moment the required checks stop being required, GitHub merges them, failing checks or not. To change something on `main` directly, first turn off auto-merge on open agent PRs (or close them), or open a normal PR instead.

## One-time setup (repository owner)

1. **Merge this pipeline's own PR** with an admin override. Its checks can't pass until the workflows exist on `main`.
2. **Claude credentials:** run `claude setup-token` locally and save the token as the repository secret `CLAUDE_CODE_OAUTH_TOKEN`, or save an API key as `ANTHROPIC_API_KEY`.
3. **Install the Claude GitHub App** (https://github.com/apps/claude) on the repository. The `@claude` workflow uses it.
4. **Create the agent GitHub App** (Settings → Developer settings → GitHub Apps → New), named for example `anyscp-agent`:
   - Repository permissions: Contents **read & write**, Pull requests **read & write**, Issues **read & write**, Actions **read & write**, Checks **read**, Workflows **read & write**.
   - No webhook. Install it on the repository.
   - Save its App ID as the repository **variable** `AGENT_APP_ID` and a generated private key as the **secret** `AGENT_APP_PRIVATE_KEY`.
   - The agent needs its own identity: pushes made with the default `GITHUB_TOKEN` don't trigger CI, and with a separate identity you can approve agent PRs yourself.
5. **Linear:** create a personal API key (Linear → Settings → API) and save it as the secret `LINEAR_API_KEY`. Optionally install Linear's GitHub integration so PRs show up on issues.
6. **Repository settings:** enable _Allow auto-merge_ and _Automatically delete head branches_; set squash merging as the only method.
7. **Ruleset for `main`** (Settings → Rules): require a pull request (0 approvals); require status checks `ci-ok`, `agent-review` and `guardrails`; require branches to be up to date; block force pushes; require linear history.
8. **Variables:** `AGENT_ENABLED=true`. Optional: `AGENT_MAX_CONCURRENT` (2), `AGENT_MAX_FIX_ATTEMPTS` (3), `AGENT_IMPLEMENT_MODEL` and `AGENT_REVIEW_MODEL` (both default `claude-opus-5-5`), and `MAINTAINERS` (comma-separated logins; defaults to the repository owner).

## Costs and limits

- GitHub Actions minutes are cheap here; model usage is not. Each PR push runs three reviews, and each implement or fix run is a long agent session. Cap spend with `AGENT_MAX_CONCURRENT`, `AGENT_MAX_FIX_ATTEMPTS` and the review model variable.
- Every community PR push runs three reviews plus the report. Close spam PRs promptly; there is no cost cap per contributor.
- The pipeline proves behaviour through tests. It doesn't replace judgement on product direction, UX or security-sensitive design. Keep those decisions in the issue.
