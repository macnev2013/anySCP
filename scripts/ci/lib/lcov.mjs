// Minimal LCOV parser: per file, which executable lines were hit.
// GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
import path from "node:path";

/**
 * @typedef {Map<string, Map<number, number>>} Coverage  file -> (line -> hit count)
 */

/**
 * Normalise an LCOV `SF:` path to a forward-slash path relative to `root`.
 * @param {string} file
 * @param {string} root
 * @returns {string}
 */
export function normalisePath(file, root) {
  // Reports written on Windows use backslashes; treat both separators alike.
  const portable = file.replace(/\\/g, "/");
  if (!path.isAbsolute(portable) && !/^[A-Za-z]:\//.test(portable)) {
    return path.posix.normalize(portable).replace(/^\.\//, "");
  }
  const absolute = portable;
  return path.relative(root, absolute).split(path.sep).join("/");
}

/**
 * Parse LCOV text. Hit counts for the same line from several records (for
 * example a Rust generic instantiated twice) are summed.
 * @param {string} text
 * @param {string} root  repository root, used to make paths relative
 * @param {Coverage} [into]  merge into an existing map
 * @returns {Coverage}
 */
export function parseLcov(text, root, into = new Map()) {
  /** @type {Map<number, number> | null} */
  let lines = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("SF:")) {
      const file = normalisePath(line.slice(3), root);
      lines = into.get(file) ?? new Map();
      into.set(file, lines);
    } else if (line.startsWith("DA:") && lines !== null) {
      const [lineNo, hits] = line.slice(3).split(",");
      const n = Number(lineNo);
      const h = Number(hits);
      if (Number.isInteger(n) && Number.isFinite(h)) {
        lines.set(n, (lines.get(n) ?? 0) + h);
      }
    } else if (line === "end_of_record") {
      lines = null;
    }
  }
  return into;
}
