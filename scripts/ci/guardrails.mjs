#!/usr/bin/env node
// Guardrail paths: files that define how code is checked, what the agents are
// told, what the app is allowed to do, or what code it pulls in. An agent must
// never be able to weaken these on its own, so a PR touching any of them needs
// an approving review from a maintainer on its latest commit, and never
// auto-merges without one.
//
// Usage:
//   node scripts/ci/guardrails.mjs            Touched guardrail files, as JSON.
//   node scripts/ci/guardrails.mjs approved   "1" if a maintainer approved the
//                                             PR head commit, else "0".
//   node scripts/ci/guardrails.mjs blocked    "1" if a maintainer's latest
//                                             review requests changes, else "0".
// Env: BASE_REF (default origin/main); for `approved`: GITHUB_TOKEN,
//      GITHUB_REPOSITORY, PR_NUMBER, HEAD_SHA, PR_AUTHOR, MAINTAINERS
//      (comma-separated logins).
//
// GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
import { pathToFileURL } from "node:url";
import { git, mergeBase, parseNameStatus } from "./lib/diff.mjs";

/** @type {{ pattern: RegExp, why: string }[]} */
export const GUARDRAILS = [
  { pattern: /^\.github\//, why: "CI, review and agent workflows" },
  { pattern: /^\.claude\//, why: "agent settings, hooks and subagents" },
  { pattern: /^CLAUDE\.md$/, why: "agent instructions" },
  { pattern: /^docs\/engineering\//, why: "engineering standards and review rubric" },
  { pattern: /^scripts\//, why: "CI gates and agent tooling" },
  {
    pattern:
      /^(eslint\.config\.js|vitest\.config\.ts|vitest\.setup\.ts|stryker\.config\.mjs|tsconfig(\.\w+)?\.json|\.prettierrc\.json|\.prettierignore|\.gitattributes|\.editorconfig|\.gitignore)$/,
    why: "lint, format, type and test configuration",
  },
  {
    pattern: /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
    why: "frontend dependencies",
  },
  { pattern: /^src-tauri\/(Cargo\.toml|Cargo\.lock)$/, why: "Rust dependencies and lint policy" },
  {
    pattern: /^src-tauri\/(clippy\.toml|rustfmt\.toml|deny\.toml|\.config\/)/,
    why: "Rust lint, format and test configuration",
  },
  { pattern: /^src-tauri\/(capabilities\/|tauri\.conf\.json$)/, why: "app permissions and CSP" },
  {
    pattern: /^tests\/(?!e2e\/specs\/)/,
    why: "test infrastructure (E2E specs themselves are not guarded)",
  },
  { pattern: /^Makefile$/, why: "test infrastructure" },
];

/**
 * @param {string} file
 * @returns {string | null}  why the file is guarded, or null
 */
export function guardrailReason(file) {
  return GUARDRAILS.find((g) => g.pattern.test(file))?.why ?? null;
}

/**
 * @param {string[]} files
 * @returns {{ file: string, why: string }[]}
 */
export function touchedGuardrails(files) {
  /** @type {{ file: string, why: string }[]} */
  const out = [];
  for (const file of files) {
    const why = guardrailReason(file);
    if (why !== null) out.push({ file, why });
  }
  return out;
}

/**
 * @typedef {{ state: string, commit_id: string, user: { login: string, type: string } | null }} Review
 */

/**
 * True when a maintainer (not a bot, not the PR author) has approved the given
 * commit and has not since requested changes on it.
 * @param {Review[]} reviews  in chronological order, as GitHub returns them
 * @param {string} headSha
 * @param {string[]} maintainers  logins allowed to approve
 * @param {string} author  PR author login
 * @returns {boolean}
 */
export function maintainerApproved(reviews, headSha, maintainers, author) {
  /** @type {Map<string, string>} */
  const latest = new Map();
  for (const r of reviews) {
    if (r.user === null || r.user.type !== "User") continue;
    if (r.commit_id !== headSha) continue;
    if (r.state === "COMMENTED") continue;
    latest.set(r.user.login.toLowerCase(), r.state);
  }
  const allowed = new Set(maintainers.map((m) => m.toLowerCase()));
  allowed.delete(author.toLowerCase());
  return [...latest].some(([login, state]) => allowed.has(login) && state === "APPROVED");
}

/**
 * True when any maintainer's latest decisive review (on any commit) requests
 * changes. With zero required approvals GitHub would not block on this itself,
 * so the guardrails check does.
 * @param {Review[]} reviews  chronological
 * @param {string[]} maintainers
 * @returns {boolean}
 */
export function maintainerRequestedChanges(reviews, maintainers) {
  const allowed = new Set(maintainers.map((m) => m.toLowerCase()));
  /** @type {Map<string, string>} */
  const latest = new Map();
  for (const r of reviews) {
    if (r.user === null || r.user.type !== "User") continue;
    if (r.state !== "APPROVED" && r.state !== "CHANGES_REQUESTED" && r.state !== "DISMISSED") {
      continue;
    }
    latest.set(r.user.login.toLowerCase(), r.state);
  }
  return [...latest].some(([login, state]) => allowed.has(login) && state === "CHANGES_REQUESTED");
}

/**
 * Fetch every review on a PR (paginated).
 * @param {string} repo  owner/name
 * @param {string} pr
 * @param {string} token
 * @returns {Promise<Review[]>}
 */
async function fetchReviews(repo, pr, token) {
  /** @type {Review[]} */
  const all = [];
  for (let page = 1; page <= 20; page += 1) {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/pulls/${pr}/reviews?per_page=100&page=${page}`,
      { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } },
    );
    if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
    /** @type {Review[]} */
    const batch = await res.json();
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

/**
 * @param {string} name
 * @returns {string}
 */
function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** @param {"approved" | "blocked"} mode */
async function reviewStatus(mode) {
  const reviews = await fetchReviews(
    requireEnv("GITHUB_REPOSITORY"),
    requireEnv("PR_NUMBER"),
    requireEnv("GITHUB_TOKEN"),
  );
  const maintainers = requireEnv("MAINTAINERS")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  if (mode === "blocked") {
    process.stdout.write(maintainerRequestedChanges(reviews, maintainers) ? "1" : "0");
    return;
  }
  const ok = maintainerApproved(
    reviews,
    requireEnv("HEAD_SHA"),
    maintainers,
    requireEnv("PR_AUTHOR"),
  );
  process.stdout.write(ok ? "1" : "0");
}

function main() {
  const command = process.argv[2];
  if (command === "approved" || command === "blocked") {
    reviewStatus(command).catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
    return;
  }
  const files = parseNameStatus(git(["diff", "--name-status", "-M", mergeBase(), "HEAD"])).flatMap(
    (f) => (f.oldPath !== f.path ? [f.oldPath, f.path] : [f.path]),
  );
  process.stdout.write(JSON.stringify(touchedGuardrails(files)));
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
