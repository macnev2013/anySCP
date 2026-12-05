#!/usr/bin/env node
// Anti-cheat guards for pull requests.
//
// Coding agents under pressure to turn CI green tend to take shortcuts: skip
// or delete a failing test, weaken an assertion, silence a linter, or leave a
// TODO for later. Each rule below fails the PR when the diff takes one of these
// shortcuts, and says exactly what to do instead.
//
// Rules marked `overridable` can be waived for a PR by a human approval of the
// latest commit (the workflow sets GUARDS_HUMAN_APPROVED=1). The others cannot.
//
// Usage: node scripts/ci/guards.mjs      Env: BASE_REF (default origin/main)
//
// GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { git, mergeBase, addedLineEntries, linesByFile } from "./lib/diff.mjs";

export const MAX_CHANGED_LINES = 800;

/** @param {string} file */
export const isTsTest = (file) =>
  /^src\/.*\.(test|spec)\.(ts|tsx)$/.test(file) || /^src\/(?:.*\/)?__tests__\//.test(file);
/** @param {string} file */
export const isTsSource = (file) => /^(src|scripts)\/.*\.(ts|tsx|mjs|js)$/.test(file);
/** @param {string} file */
export const isRust = (file) => /^src-tauri\/src\/.*\.rs$/.test(file);
/** @param {string} file */
export const isCode = (file) => isTsSource(file) || isRust(file);

/** Files that never count towards PR size. */
/** @param {string} file */
export const isSizeExempt = (file) =>
  /(^|\/)(pnpm-lock\.yaml|Cargo\.lock|eslint-suppressions\.json)$/.test(file) ||
  /^src-tauri\/(gen|icons)\//.test(file) ||
  /\.(png|ico|icns|gif|svg|snap)$/.test(file);

/**
 * @typedef {import("./lib/diff.mjs").AddedLine} AddedLine
 * @typedef {{ rule: string, file?: string, line?: number, message: string, overridable: boolean }} Violation
 * @typedef {{ id: string, overridable: boolean, applies: (l: AddedLine) => boolean, pattern: RegExp, message: string }} LineRule
 */

/** @type {LineRule[]} */
export const LINE_RULES = [
  {
    id: "focused-or-skipped-test",
    overridable: false,
    applies: (l) => isTsTest(l.file),
    pattern:
      /\b(it|test|describe|suite)\.(only|skip|todo|skipIf|runIf)\b|\b[xf](it|describe|test)\s*\(/,
    message:
      "Do not commit focused, skipped or todo tests. Make the test pass, or delete it and open a Linear issue for the gap.",
  },
  {
    id: "ignored-rust-test",
    overridable: false,
    applies: (l) => isRust(l.file),
    pattern: /#\[\s*ignore\b/,
    message:
      "Do not add #[ignore]. Make the test pass or move it to the E2E suite if it needs real I/O.",
  },
  {
    id: "lint-suppression",
    overridable: true,
    applies: (l) => isTsSource(l.file),
    pattern: /eslint-disable|@ts-ignore|@ts-nocheck/,
    message:
      "Do not suppress lint or type errors. Fix the code. If the rule is wrong, change eslint.config.js in a separate, human-reviewed PR.",
  },
  {
    id: "ts-expect-error-in-source",
    overridable: true,
    applies: (l) => isTsSource(l.file) && !isTsTest(l.file),
    pattern: /@ts-expect-error/,
    message: "@ts-expect-error is only allowed in tests. Fix the types in production code.",
  },
  {
    id: "type-escape-hatch",
    overridable: true,
    applies: (l) => isTsSource(l.file) && !isTsTest(l.file),
    pattern: /\bas\s+unknown\s+as\b|\bas\s+any\b|:\s*any\b|<any>/,
    message:
      "Do not launder types through `any` or `as unknown as`. Model the type, or validate untrusted data at the boundary.",
  },
  {
    id: "rust-allow-attribute",
    overridable: true,
    applies: (l) => isRust(l.file),
    pattern: /#!?\[\s*allow\s*\(/,
    message:
      'Use #[expect(lint, reason = "...")] instead of #[allow(...)], so the suppression errors once it is no longer needed.',
  },
  {
    id: "weak-assertion",
    overridable: true,
    applies: (l) => isTsTest(l.file),
    pattern:
      /\.(toBeTruthy|toBeFalsy|toBeDefined)\(\)|expect\.anything\(\)|\.toHaveBeenCalled\(\)|expect\((true|false)\)/,
    message:
      "Weak assertion. Assert the exact value: toBe/toEqual/toStrictEqual, toHaveBeenCalledWith(...), toHaveBeenCalledTimes(n).",
  },
  {
    id: "weak-rust-assertion",
    overridable: true,
    applies: (l) => isRust(l.file),
    pattern:
      /assert!\(\s*(true|!false)\s*\)|assert!\([^)]*\.is_ok\(\)\s*\)|assert!\([^)]*\.is_some\(\)\s*\)/,
    message:
      "Weak assertion. Compare the actual value with assert_eq!/assert_matches!, or unwrap and assert on the contents.",
  },
  {
    id: "untracked-todo",
    overridable: false,
    applies: (l) => isCode(l.file),
    pattern: /\b(TODO|FIXME|XXX|HACK)\b(?![^\n]*\bANY-\d+\b)/,
    message:
      "TODO/FIXME must reference a Linear issue, e.g. `// TODO(ANY-123): ...`. Better: just do it now.",
  },
  {
    id: "debug-leftover",
    overridable: false,
    applies: (l) => isCode(l.file),
    pattern: /\bconsole\.(log|debug|trace)\(|\bdebugger\b|\bdbg!\(/,
    message: "Remove debugging output before committing.",
  },
];

/**
 * Apply the per-line rules to the added lines of a diff.
 * @param {AddedLine[]} lines
 * @returns {Violation[]}
 */
export function checkAddedLines(lines) {
  /** @type {Violation[]} */
  const out = [];
  for (const l of lines) {
    // CI and agent scripts quote the patterns they detect and print to stdout
    // by design; they are guardrail files and always get human review instead.
    if (l.file.startsWith("scripts/")) continue;
    for (const rule of LINE_RULES) {
      if (rule.applies(l) && rule.pattern.test(l.text)) {
        out.push({
          rule: rule.id,
          file: l.file,
          line: l.line,
          message: rule.message,
          overridable: rule.overridable,
        });
      }
    }
  }
  return out;
}

/**
 * Every `#[expect(...)]` attribute that starts on an added line must carry a
 * `reason = "..."`. Attributes can span lines after rustfmt, so this reads the
 * whole attribute from the file rather than the single diff line.
 * @param {string} file
 * @param {string} text  file contents at HEAD
 * @param {Set<number>} addedLines
 * @returns {Violation[]}
 */
export function checkRustExpectReasons(file, text, addedLines) {
  /** @type {Violation[]} */
  const out = [];
  const opener = /#!?\[\s*expect\s*\(/g;
  let match;
  while ((match = opener.exec(text)) !== null) {
    const line = text.slice(0, match.index).split("\n").length;
    if (!addedLines.has(line)) continue;
    let depth = 1;
    let i = match.index + match[0].length;
    while (i < text.length && depth > 0) {
      const ch = text[i];
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      i += 1;
    }
    const body = text.slice(match.index, i);
    if (!/\breason\s*=\s*"[^"]{10,}"/.test(body)) {
      out.push({
        rule: "rust-expect-without-reason",
        file,
        line,
        overridable: true,
        message:
          'Every #[expect(...)] needs reason = "..." (at least 10 characters) explaining why the lint does not apply here.',
      });
    }
  }
  return out;
}

const TS_TEST_CASE = /\b(?:it|test)(?:\.each\([^)]*\)(?:\([^)]*\))?)?\s*\(/g;
const TS_ASSERTION = /\bexpect\s*\(|\bexpect\.assertions\s*\(/g;
const RUST_TEST_CASE = /#\[\s*(?:tokio::)?test\b/g;
const RUST_ASSERTION = /\b(?:assert|assert_eq|assert_ne|assert_matches|debug_assert)!\s*\(/g;

/**
 * Count test cases and assertions in a set of files' contents.
 * @param {Map<string, string>} contents  path -> file text
 * @returns {{ tests: number, assertions: number }}
 */
export function countTests(contents) {
  let tests = 0;
  let assertions = 0;
  for (const [file, text] of contents) {
    if (isTsTest(file)) {
      tests += (text.match(TS_TEST_CASE) ?? []).length;
      assertions += (text.match(TS_ASSERTION) ?? []).length;
    } else if (isRust(file)) {
      tests += (text.match(RUST_TEST_CASE) ?? []).length;
      assertions += (text.match(RUST_ASSERTION) ?? []).length;
    }
  }
  return { tests, assertions };
}

/**
 * @param {{ tests: number, assertions: number }} before
 * @param {{ tests: number, assertions: number }} after
 * @returns {Violation[]}
 */
export function checkTestCounts(before, after) {
  /** @type {Violation[]} */
  const out = [];
  if (after.tests < before.tests) {
    out.push({
      rule: "tests-removed",
      overridable: true,
      message: `The PR removes ${before.tests - after.tests} test case(s) (${before.tests} -> ${after.tests}). Tests may only be removed with human approval; replace them with equivalent or stronger tests instead.`,
    });
  }
  if (after.assertions < before.assertions) {
    out.push({
      rule: "assertions-removed",
      overridable: true,
      message: `The PR removes ${before.assertions - after.assertions} assertion(s) (${before.assertions} -> ${after.assertions}). Do not weaken tests to make them pass; fix the code.`,
    });
  }
  return out;
}

/**
 * @typedef {Record<string, Record<string, { count: number }>>} Suppressions
 */

/**
 * The ESLint baseline may only shrink. Introducing a baseline where the base
 * branch had none is a one-off policy decision, so it needs a maintainer
 * (overridable) rather than being treated as growth.
 * @param {Suppressions | null} before  null when the base has no baseline file
 * @param {Suppressions | null} after   null when the head has no baseline file
 * @returns {Violation[]}
 */
export function checkSuppressions(before, after) {
  if (after === null) return [];
  if (before === null) {
    return Object.keys(after).length === 0
      ? []
      : [
          {
            rule: "suppressions-introduced",
            file: "eslint-suppressions.json",
            overridable: true,
            message:
              "This PR introduces an ESLint suppressions baseline. That is a policy decision a maintainer must approve.",
          },
        ];
  }
  /** @type {Violation[]} */
  const out = [];
  for (const [file, rules] of Object.entries(after)) {
    for (const [rule, { count }] of Object.entries(rules)) {
      const was = before[file]?.[rule]?.count ?? 0;
      if (count > was) {
        out.push({
          rule: "suppressions-grew",
          file,
          overridable: false,
          message: `eslint-suppressions.json grew for ${rule} (${was} -> ${count}). The baseline may only shrink: fix the new violation instead of suppressing it.`,
        });
      }
    }
  }
  return out;
}

/**
 * @param {Map<string, { added: string[], removed: string[] }>} files
 * @returns {Violation[]}
 */
export function checkSize(files) {
  let total = 0;
  for (const [file, { added, removed }] of files) {
    if (!isSizeExempt(file)) total += added.length + removed.length;
  }
  if (total <= MAX_CHANGED_LINES) return [];
  return [
    {
      rule: "pr-too-large",
      overridable: true,
      message: `The PR changes ${total} lines (limit ${MAX_CHANGED_LINES}, lockfiles excluded). Split it into smaller PRs that each leave main working; big diffs cannot be reviewed reliably.`,
    },
  ];
}

/**
 * @param {Violation[]} violations
 * @param {boolean} humanApproved
 * @returns {{ blocking: Violation[], waived: Violation[] }}
 */
export function partition(violations, humanApproved) {
  const waived = humanApproved ? violations.filter((v) => v.overridable) : [];
  const blocking = violations.filter((v) => !(humanApproved && v.overridable));
  return { blocking, waived };
}

/**
 * @param {Violation} v
 * @returns {string}
 */
export function formatViolation(v) {
  const where = v.file ? `${v.file}${v.line ? `:${v.line}` : ""}: ` : "";
  return `[${v.rule}] ${where}${v.message}`;
}

/**
 * Read every test-bearing file at a revision.
 * @param {string} rev
 * @returns {Map<string, string>}
 */
function readTestFiles(rev) {
  const listing = git(["ls-tree", "-r", "--name-only", rev, "--", "src", "src-tauri/src"]);
  /** @type {Map<string, string>} */
  const contents = new Map();
  for (const file of listing.split("\n")) {
    if (file === "" || !(isTsTest(file) || isRust(file))) continue;
    contents.set(file, git(["show", `${rev}:${file}`]));
  }
  return contents;
}

/**
 * @param {string} rev
 * @returns {Suppressions | null}  null when the file does not exist at `rev`
 */
function readSuppressions(rev) {
  let text;
  try {
    text = git(["show", `${rev}:eslint-suppressions.json`]);
  } catch {
    return null;
  }
  return JSON.parse(text);
}

function main() {
  const base = mergeBase();
  const patch = git(["diff", "-U0", "--no-color", "-M", base, "HEAD"]);
  const added = addedLineEntries(patch);
  /** @type {Map<string, Set<number>>} */
  const addedRust = new Map();
  for (const l of added) {
    if (!isRust(l.file)) continue;
    const set = addedRust.get(l.file) ?? new Set();
    set.add(l.line);
    addedRust.set(l.file, set);
  }
  const violations = [
    ...checkAddedLines(added),
    ...[...addedRust].flatMap(([file, lines]) =>
      checkRustExpectReasons(file, git(["show", `HEAD:${file}`]), lines),
    ),
    ...checkTestCounts(countTests(readTestFiles(base)), countTests(readTestFiles("HEAD"))),
    ...checkSuppressions(readSuppressions(base), readSuppressions("HEAD")),
    ...checkSize(linesByFile(patch)),
  ];
  const humanApproved = process.env.GUARDS_HUMAN_APPROVED === "1";
  const { blocking, waived } = partition(violations, humanApproved);

  const lines = ["## Guards", ""];
  if (blocking.length === 0 && waived.length === 0) lines.push("All guards passed.");
  for (const v of blocking) lines.push(`- :x: ${formatViolation(v)}`);
  for (const v of waived) lines.push(`- :warning: waived by human approval: ${formatViolation(v)}`);
  const text = lines.join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  if (blocking.length > 0) {
    console.error(`\nFAIL: ${blocking.length} guard violation(s).`);
    process.exit(1);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
