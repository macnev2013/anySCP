#!/usr/bin/env bash
# Prepares .agent-input/ for the community review jobs. Runs from the base
# branch's copy of this script, inside a checkout of the PR's files. Nothing
# from the PR is executed.
#
# Env: GH_TOKEN, REPO, NUMBER, BASE_SHA, BASE_DIR, LINEAR_API_KEY (optional)
#
# GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
set -euo pipefail

# The PR may ship its own agent configuration: hooks in .claude/settings.json
# run shell commands, .mcp.json adds tool servers, and CLAUDE.md files steer
# the model. Only the base branch's configuration may apply. Inputs the PR
# planted under .agent-input/ go too.
find . -path ./.agent-base -prune -o \
  \( -name .claude -o -name .mcp.json -o -name 'CLAUDE*.md' -o -name .agent-input \) -print0 |
  xargs -0 -r rm -rf
cp "$BASE_DIR/CLAUDE.md" CLAUDE.md

mkdir -p .agent-input
gh api "repos/$REPO/pulls/$NUMBER" --jq '"# " + .title + "\n\n" + (.body // "")' > .agent-input/pr.md
git diff --stat "$BASE_SHA"...HEAD > .agent-input/diffstat.txt
git diff "$BASE_SHA"...HEAD > .agent-input/pr.diff

issue="$(head -n 1 .agent-input/pr.md | grep -oE 'ANY-[0-9]+' | tail -n 1 || true)"
if [ -n "$issue" ] && [ -n "${LINEAR_API_KEY:-}" ]; then
  node "$BASE_DIR/scripts/agent/linear.mjs" get "$issue" > .agent-input/issue.md ||
    echo "_Could not load $issue from Linear._" > .agent-input/issue.md
else
  echo "_No linked Linear issue. Judge the PR against its own description._" > .agent-input/issue.md
fi
