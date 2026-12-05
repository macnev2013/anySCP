#!/usr/bin/env node
// Changed-lines coverage gate.
//
// Every executable line a PR adds or modifies in production code must be run by
// a test. Overall project coverage is low for historical reasons, so the bar is
// applied only to the diff: new code is held to the standard, old code is not an
// excuse.
//
// Usage: node scripts/ci/diff-coverage.mjs <lcov file>... [--min 90]
// Env:   BASE_REF  base to diff against (default origin/main)
//
// GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
import { readFileSync, existsSync, appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { mergeBase, diffSince } from "./lib/diff.mjs";
import { parseLcov } from "./lib/lcov.mjs";

export const DEFAULT_MIN_PERCENT = 90;

/**
 * Production source files whose changed lines are measured.
 * @param {string} file
 * @returns {boolean}
 */
export function isMeasuredSource(file) {
  if (file.startsWith("src-tauri/src/") && file.endsWith(".rs")) return true;
  if (!file.startsWith("src/")) return false;
  if (!/\.(ts|tsx)$/.test(file)) return false;
  if (/\.d\.ts$/.test(file)) return false;
  if (/\.(test|spec)\.(ts|tsx)$/.test(file)) return false;
  if (file.includes("/__tests__/")) return false;
  return true;
}

/**
 * @typedef {{ file: string, executable: number, covered: number, uncovered: number[] }} FileResult
 * @typedef {{ files: FileResult[], executable: number, covered: number, percent: number }} Result
 */

/**
 * Compare added lines against coverage data. Lines that LCOV does not list are
 * not executable (comments, types, blank lines) and are ignored.
 * @param {Map<string, Set<number>>} added
 * @param {import("./lib/lcov.mjs").Coverage} coverage
 * @returns {Result}
 */
export function evaluate(added, coverage) {
  /** @type {FileResult[]} */
  const files = [];
  let executable = 0;
  let covered = 0;
  for (const [file, lineSet] of [...added].sort(([a], [b]) => a.localeCompare(b))) {
    if (!isMeasuredSource(file)) continue;
    const hits = coverage.get(file);
    if (hits === undefined) continue;
    /** @type {number[]} */
    const uncovered = [];
    let fileExecutable = 0;
    for (const line of [...lineSet].sort((a, b) => a - b)) {
      const count = hits.get(line);
      if (count === undefined) continue;
      fileExecutable += 1;
      if (count === 0) uncovered.push(line);
    }
    if (fileExecutable === 0) continue;
    executable += fileExecutable;
    covered += fileExecutable - uncovered.length;
    files.push({
      file,
      executable: fileExecutable,
      covered: fileExecutable - uncovered.length,
      uncovered,
    });
  }
  const percent = executable === 0 ? 100 : (covered / executable) * 100;
  return { files, executable, covered, percent };
}

/**
 * Collapse sorted line numbers into ranges: [3,4,5,9] -> "3-5, 9".
 * @param {number[]} lines
 * @returns {string}
 */
export function formatRanges(lines) {
  /** @type {string[]} */
  const parts = [];
  let i = 0;
  while (i < lines.length) {
    const start = lines[i] ?? 0;
    let end = start;
    while (i + 1 < lines.length && lines[i + 1] === end + 1) {
      i += 1;
      end = lines[i] ?? end;
    }
    parts.push(start === end ? `${start}` : `${start}-${end}`);
    i += 1;
  }
  return parts.join(", ");
}

/**
 * @param {Result} result
 * @param {number} min
 * @returns {string}
 */
export function report(result, min) {
  const out = [
    `## Changed-lines coverage: ${result.percent.toFixed(1)}% (${result.covered}/${result.executable}, minimum ${min}%)`,
    "",
  ];
  if (result.executable === 0) {
    out.push("No executable production lines changed.");
    return out.join("\n");
  }
  out.push("| File | Covered | Uncovered changed lines |", "| --- | --- | --- |");
  for (const f of result.files) {
    out.push(
      `| \`${f.file}\` | ${f.covered}/${f.executable} | ${f.uncovered.length ? formatRanges(f.uncovered) : "-"} |`,
    );
  }
  return out.join("\n");
}

function main() {
  const args = process.argv.slice(2);
  let min = DEFAULT_MIN_PERCENT;
  /** @type {string[]} */
  const lcovFiles = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--min") {
      min = Number(args[i + 1]);
      i += 1;
    } else {
      lcovFiles.push(args[i] ?? "");
    }
  }
  const root = process.cwd();
  /** @type {import("./lib/lcov.mjs").Coverage} */
  const coverage = new Map();
  for (const file of lcovFiles) {
    if (!existsSync(file)) {
      console.error(`Coverage file not found: ${file}`);
      process.exit(2);
    }
    parseLcov(readFileSync(file, "utf8"), root, coverage);
  }
  const { added } = diffSince(mergeBase(), ["src", "src-tauri/src"]);
  const result = evaluate(added, coverage);
  const text = report(result, min);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  if (result.percent < min) {
    console.error(
      `\nFAIL: ${result.percent.toFixed(1)}% of changed executable lines are covered; at least ${min}% is required.\n` +
        "Add tests that execute the uncovered lines listed above, or delete the code if it is unreachable.",
    );
    process.exit(1);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
