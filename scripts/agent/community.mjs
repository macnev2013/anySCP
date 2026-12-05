#!/usr/bin/env node
// Community PR report: turns the three reviewers' verdicts plus a written
// report into one maintainer-facing comment, and decides the label.
//
// Community (fork) PRs never merge automatically. A maintainer reads this
// comment and merges by hand.
//
//   node scripts/agent/community.mjs schema
//       JSON Schema for the report agent's structured output.
//   node scripts/agent/community.mjs extract <out.json>
//       Reads STRUCTURED_OUTPUT (or the final message in EXECUTION_FILE),
//       validates it, refuses to write it if it contains a secret (values in
//       env vars named SECRET_*), and writes it to <out.json>.
//   node scripts/agent/community.mjs compose <verdicts-dir> <report.json> <comment.md>
//       Writes the PR comment and prints "ready" or "changes".
//   node scripts/agent/community.mjs scan <file>...
//       Exits 1 if any file contains a SECRET_* value.
//
// GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REVIEWERS, aggregate, extractJson, finalResultText, validateVerdict } from "./verdict.mjs";

export const COMMUNITY_MARKER = "<!-- community-review -->";
export const LABEL_READY = "community: ready to merge";
export const LABEL_CHANGES = "community: changes requested";

const REPORT_FIELDS = /** @type {const} */ ([
  "overview",
  "implementation",
  "fixes",
  "testing",
  "merge_notes",
]);

/** JSON Schema handed to the report agent via --json-schema. */
export const REPORT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [...REPORT_FIELDS],
  properties: Object.fromEntries(REPORT_FIELDS.map((k) => [k, { type: "string" }])),
};

/**
 * @typedef {{ overview: string, implementation: string, fixes: string, testing: string,
 *   merge_notes: string }} Report
 */

/**
 * @param {unknown} value
 * @returns {string[]}  problems; empty when valid
 */
export function validateReport(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return ["report is not a JSON object"];
  }
  const r = /** @type {Record<string, unknown>} */ (value);
  /** @type {string[]} */
  const errors = [];
  for (const key of Object.keys(r)) {
    if (!(/** @type {readonly string[]} */ (REPORT_FIELDS).includes(key))) {
      errors.push(`unexpected key "${key}"`);
    }
  }
  for (const key of REPORT_FIELDS) {
    if (typeof r[key] !== "string" || /** @type {string} */ (r[key]).trim() === "") {
      errors.push(`${key} is empty`);
    }
  }
  return errors;
}

/**
 * Names of the secrets whose value (or any long line of it, for multi-line
 * keys, or its base64 form) appears in `text`. Values shorter than 12
 * characters are ignored: they are not secrets worth leaking and would match
 * by chance.
 * @param {string} text
 * @param {Record<string, string | undefined>} secrets  name → value
 * @returns {string[]}
 */
export function findSecrets(text, secrets) {
  /** @type {string[]} */
  const found = [];
  for (const [name, value] of Object.entries(secrets)) {
    if (!value) continue;
    const needles = [value, Buffer.from(value).toString("base64")]
      .concat(value.split(/\r?\n/))
      .map((s) => s.trim())
      .filter((s) => s.length >= 12 && !/^-----(BEGIN|END) /.test(s));
    if (needles.some((n) => text.includes(n))) found.push(name);
  }
  return found;
}

/**
 * @param {{ pass: boolean, findingsMarkdown: string, report: Report | null }} input
 * @returns {string}
 */
export function composeComment({ pass, findingsMarkdown, report }) {
  const out = [
    COMMUNITY_MARKER,
    pass
      ? "## Community PR review: ✅ ready for a maintainer to merge"
      : "## Community PR review: ❌ changes requested",
    "",
    pass
      ? `The three review agents found nothing blocking. Labelled \`${LABEL_READY}\`. A maintainer still reads and merges it by hand: community PRs never merge automatically.`
      : `The review agents found problems that must be fixed before this can merge. Labelled \`${LABEL_CHANGES}\`. Push fixes to this branch and the review runs again.`,
    "",
  ];
  if (report) {
    out.push(
      "### What this PR does",
      "",
      report.overview.trim(),
      "",
      "### How it is implemented",
      "",
      report.implementation.trim(),
      "",
      "### Required fixes",
      "",
      report.fixes.trim(),
      "",
      "### Testing",
      "",
      report.testing.trim(),
      "",
      "### Notes for the maintainer",
      "",
      report.merge_notes.trim(),
      "",
    );
  } else {
    out.push("_The written report could not be produced; the reviewers' findings follow._", "");
  }
  const findings = findingsMarkdown.split("\n").slice(1).join("\n").trim();
  out.push(
    "<details><summary>Reviewer verdicts and findings</summary>",
    "",
    findings.replace(/^## Agent review:/m, "#### Agent review:"),
    "",
    "</details>",
    "",
    "_Automated review by the anySCP review agents. It can be wrong: reply on the PR if a finding is mistaken._",
  );
  return `${out.join("\n")}\n`;
}

/** @param {string} dir */
function loadVerdicts(dir) {
  /** @type {import("./verdict.mjs").Verdict[]} */
  const verdicts = [];
  /** @type {string[]} */
  const missing = [];
  const files = existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String) : [];
  for (const reviewer of REVIEWERS) {
    const match = files.find((f) => path.basename(f) === `verdict-${reviewer}.json`);
    const value =
      match === undefined ? null : JSON.parse(readFileSync(path.join(dir, match), "utf8"));
    if (value === null || validateVerdict(value, reviewer).length > 0) missing.push(reviewer);
    else verdicts.push(value);
  }
  return { verdicts, missing };
}

/** Secrets to scan for: every env var named SECRET_<NAME>. */
function secretsFromEnv() {
  return Object.fromEntries(
    Object.entries(process.env)
      .filter(([k]) => k.startsWith("SECRET_"))
      .map(([k, v]) => [k.slice("SECRET_".length), v]),
  );
}

function extractCommand() {
  const [outFile = ""] = process.argv.slice(3);
  const structured = process.env.STRUCTURED_OUTPUT;
  let raw;
  if (structured && structured.trim() !== "") {
    raw = structured;
  } else {
    const file = process.env.EXECUTION_FILE ?? "";
    if (!file || !existsSync(file)) throw new Error("No STRUCTURED_OUTPUT and no EXECUTION_FILE");
    const text = finalResultText(JSON.parse(readFileSync(file, "utf8")));
    if (text === null) throw new Error("Execution log has no final result message");
    raw = JSON.stringify(extractJson(text));
  }
  const leaked = findSecrets(raw, secretsFromEnv());
  if (leaked.length > 0) {
    throw new Error(`Report contains secret material (${leaked.join(", ")}); not publishing it.`);
  }
  const value = JSON.parse(raw);
  const errors = validateReport(value);
  if (errors.length > 0) throw new Error(`Invalid report:\n- ${errors.join("\n- ")}`);
  writeFileSync(outFile, `${JSON.stringify(value, null, 2)}\n`);
}

/** Exit 1 when any of the given files contains secret material. */
function scanCommand() {
  const files = process.argv.slice(3).filter((f) => existsSync(f));
  const leaked = findSecrets(
    files.map((f) => readFileSync(f, "utf8")).join("\n"),
    secretsFromEnv(),
  );
  if (leaked.length > 0) throw new Error(`Secret material found (${leaked.join(", ")}).`);
}

function composeCommand() {
  const [dir = "", reportFile = "", commentFile = ""] = process.argv.slice(3);
  const { verdicts, missing } = loadVerdicts(dir);
  const { pass, markdown } = aggregate(verdicts, missing);
  const report =
    reportFile && existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, "utf8")) : null;
  const usable = report !== null && validateReport(report).length === 0 ? report : null;
  const comment = composeComment({ pass, findingsMarkdown: markdown, report: usable });
  const leaked = findSecrets(comment, secretsFromEnv());
  if (leaked.length > 0)
    throw new Error(`Comment contains secret material (${leaked.join(", ")}).`);
  writeFileSync(commentFile, comment);
  process.stdout.write(pass ? "ready" : "changes");
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv[2] === "schema") process.stdout.write(JSON.stringify(REPORT_SCHEMA));
    else if (process.argv[2] === "extract") extractCommand();
    else if (process.argv[2] === "compose") composeCommand();
    else if (process.argv[2] === "scan") scanCommand();
    else throw new Error(`Unknown command: ${process.argv[2] ?? "(none)"}`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
