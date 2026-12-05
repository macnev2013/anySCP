// Shared helpers for reading a pull request's diff.
// GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
import { execFileSync } from "node:child_process";

/**
 * Run git and return stdout. Throws with git's stderr on failure.
 * @param {string[]} args
 * @returns {string}
 */
export function git(args) {
  // stderr is captured (not echoed) so expected failures, such as asking for a
  // file that does not exist at a revision, do not clutter CI logs; it is still
  // available on the thrown error.
  return execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * The merge base between HEAD and the PR base branch. `BASE_REF` defaults to
 * origin/main; CI sets it to the PR's base SHA.
 * @returns {string}
 */
export function mergeBase() {
  const base = process.env.BASE_REF || "origin/main";
  return git(["merge-base", base, "HEAD"]).trim();
}

/**
 * @typedef {{ status: "A" | "M" | "D" | "R", path: string, oldPath: string }} ChangedFile
 */

/**
 * Parse `git diff --name-status -M` output.
 * @param {string} text
 * @returns {ChangedFile[]}
 */
export function parseNameStatus(text) {
  /** @type {ChangedFile[]} */
  const files = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const parts = line.split("\t");
    const code = parts[0] ?? "";
    const kind = code.charAt(0);
    if (kind === "R" || kind === "C") {
      files.push({ status: "R", oldPath: parts[1] ?? "", path: parts[2] ?? "" });
    } else if (kind === "A" || kind === "M" || kind === "D") {
      files.push({ status: kind, oldPath: parts[1] ?? "", path: parts[1] ?? "" });
    } else if (kind === "T") {
      files.push({ status: "M", oldPath: parts[1] ?? "", path: parts[1] ?? "" });
    }
  }
  return files;
}

/**
 * Parse a zero-context unified diff (`git diff -U0`) into the line numbers
 * added on the new side of each file. Deleted files are omitted.
 * @param {string} text
 * @returns {Map<string, Set<number>>}
 */
export function parseAddedLines(text) {
  /** @type {Map<string, Set<number>>} */
  const result = new Map();
  /** @type {Set<number> | null} */
  let current = null;
  let nextLine = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("+++ ")) {
      const target = line.slice(4).trim();
      if (target === "/dev/null") {
        current = null;
      } else {
        const path = target.startsWith("b/") ? target.slice(2) : target;
        current = result.get(path) ?? new Set();
        result.set(path, current);
      }
      continue;
    }
    if (line.startsWith("--- ")) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      nextLine = Number(hunk[1]);
      continue;
    }
    if (current === null) continue;
    if (line.startsWith("+")) {
      current.add(nextLine);
      nextLine += 1;
    } else if (line.startsWith(" ")) {
      nextLine += 1;
    }
  }
  return result;
}

/**
 * Lines added in each file, plus their text, between the merge base and HEAD.
 * @param {string} base
 * @param {string[]} [paths]
 * @returns {{ added: Map<string, Set<number>>, patch: string }}
 */
export function diffSince(base, paths = []) {
  const patch = git(["diff", "-U0", "--no-color", "-M", base, "HEAD", "--", ...paths]);
  return { added: parseAddedLines(patch), patch };
}

/**
 * @typedef {{ file: string, line: number, text: string }} AddedLine
 */

/**
 * Every added line in a unified diff, with its new-side line number.
 * @param {string} patch
 * @returns {AddedLine[]}
 */
export function addedLineEntries(patch) {
  /** @type {AddedLine[]} */
  const out = [];
  /** @type {string | null} */
  let file = null;
  let nextLine = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("+++ ")) {
      const target = line.slice(4).trim();
      file = target === "/dev/null" ? null : target.replace(/^b\//, "");
      continue;
    }
    if (line.startsWith("--- ")) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      nextLine = Number(hunk[1]);
      continue;
    }
    if (file === null) continue;
    if (line.startsWith("+")) {
      out.push({ file, line: nextLine, text: line.slice(1) });
      nextLine += 1;
    } else if (line.startsWith(" ")) {
      nextLine += 1;
    }
  }
  return out;
}

/**
 * Extract added and removed line text per file from a unified diff.
 * @param {string} patch
 * @returns {Map<string, { added: string[], removed: string[] }>}
 */
export function linesByFile(patch) {
  /** @type {Map<string, { added: string[], removed: string[] }>} */
  const files = new Map();
  /** @type {{ added: string[], removed: string[] } | null} */
  let current = null;
  let oldPath = "";
  for (const line of patch.split("\n")) {
    if (line.startsWith("--- ")) {
      const source = line.slice(4).trim();
      oldPath = source.startsWith("a/") ? source.slice(2) : source;
      continue;
    }
    if (line.startsWith("+++ ")) {
      const target = line.slice(4).trim();
      const path = target === "/dev/null" ? oldPath : target.replace(/^b\//, "");
      current = files.get(path) ?? { added: [], removed: [] };
      files.set(path, current);
      continue;
    }
    if (current === null || line.startsWith("@@")) continue;
    if (line.startsWith("+")) current.added.push(line.slice(1));
    else if (line.startsWith("-")) current.removed.push(line.slice(1));
  }
  return files;
}
