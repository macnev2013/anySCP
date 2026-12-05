#!/usr/bin/env node
// Emit Stryker `--mutate` targets covering exactly the production TypeScript
// lines a PR added or changed, e.g. "src/a.ts:10-14,src/b.tsx:3-3".
// Prints nothing when no production TypeScript changed.
//
// Env: BASE_REF (default origin/main)
// GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
import { pathToFileURL } from "node:url";
import { diffSince, mergeBase } from "./lib/diff.mjs";
import { isMeasuredSource } from "./diff-coverage.mjs";

/**
 * Collapse sorted line numbers into inclusive [start, end] ranges.
 * @param {number[]} lines
 * @returns {[number, number][]}
 */
export function toRanges(lines) {
  /** @type {[number, number][]} */
  const ranges = [];
  for (const line of [...lines].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last !== undefined && line <= last[1] + 1) last[1] = Math.max(last[1], line);
    else ranges.push([line, line]);
  }
  return ranges;
}

/**
 * @param {Map<string, Set<number>>} added
 * @returns {string[]}
 */
export function mutationTargets(added) {
  /** @type {string[]} */
  const targets = [];
  for (const [file, lines] of [...added].sort(([a], [b]) => a.localeCompare(b))) {
    if (file.startsWith("src-tauri/") || !isMeasuredSource(file)) continue;
    for (const [start, end] of toRanges([...lines])) targets.push(`${file}:${start}-${end}`);
  }
  return targets;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { added } = diffSince(mergeBase(), ["src"]);
  process.stdout.write(mutationTargets(added).join(","));
}
