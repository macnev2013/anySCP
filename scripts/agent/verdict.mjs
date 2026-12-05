#!/usr/bin/env node
// Review verdicts: extract, validate and aggregate the JSON each review agent
// returns, and turn them into the required `agent-review` check.
//
//   node scripts/agent/verdict.mjs extract <reviewer> <out.json>
//       Reads STRUCTURED_OUTPUT (preferred) or the final message in
//       EXECUTION_FILE, validates it and writes it to <out.json>.
//   node scripts/agent/verdict.mjs aggregate <dir> <comment.md>
//       Reads every verdict-*.json in <dir>, writes the PR comment, and exits 1
//       if any reviewer is missing or reported a blocking finding.
//
// GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const REVIEWERS = ["correctness", "tests", "standards"];
export const COMMENT_MARKER = "<!-- agent-review -->";

/** JSON Schema handed to the reviewer via --json-schema. */
export const VERDICT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["reviewer", "verdict", "summary", "findings"],
  properties: {
    reviewer: { type: "string", enum: REVIEWERS },
    verdict: { type: "string", enum: ["approve", "request_changes"] },
    summary: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["severity", "rule", "file", "line", "title", "detail", "fix"],
        properties: {
          severity: { type: "string", enum: ["blocking", "suggestion"] },
          rule: { type: "string" },
          file: { type: "string" },
          line: { type: "integer", minimum: 0 },
          title: { type: "string" },
          detail: { type: "string" },
          fix: { type: "string" },
        },
      },
    },
  },
};

/**
 * @typedef {{ severity: "blocking" | "suggestion", rule: string, file: string, line: number,
 *   title: string, detail: string, fix: string }} Finding
 * @typedef {{ reviewer: string, verdict: "approve" | "request_changes", summary: string,
 *   findings: Finding[] }} Verdict
 */

/**
 * Validate a verdict against VERDICT_SCHEMA plus the consistency rule that
 * `request_changes` is used exactly when there is a blocking finding.
 * @param {unknown} value
 * @param {string} expectedReviewer
 * @returns {string[]}  problems; empty when valid
 */
export function validateVerdict(value, expectedReviewer) {
  /** @type {string[]} */
  const errors = [];
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return ["verdict is not a JSON object"];
  }
  const v = /** @type {Record<string, unknown>} */ (value);
  const allowed = new Set(Object.keys(VERDICT_SCHEMA.properties));
  for (const key of Object.keys(v)) if (!allowed.has(key)) errors.push(`unexpected key "${key}"`);
  if (v.reviewer !== expectedReviewer) {
    errors.push(`reviewer is ${JSON.stringify(v.reviewer)}, expected "${expectedReviewer}"`);
  }
  if (v.verdict !== "approve" && v.verdict !== "request_changes") {
    errors.push(`verdict must be "approve" or "request_changes"`);
  }
  if (typeof v.summary !== "string" || v.summary.trim() === "") errors.push("summary is empty");
  if (!Array.isArray(v.findings)) {
    errors.push("findings must be an array");
    return errors;
  }
  v.findings.forEach((f, i) => {
    if (typeof f !== "object" || f === null) {
      errors.push(`findings[${i}] is not an object`);
      return;
    }
    const finding = /** @type {Record<string, unknown>} */ (f);
    if (finding.severity !== "blocking" && finding.severity !== "suggestion") {
      errors.push(`findings[${i}].severity must be "blocking" or "suggestion"`);
    }
    for (const key of ["rule", "file", "title", "detail", "fix"]) {
      if (typeof finding[key] !== "string" || /** @type {string} */ (finding[key]).trim() === "") {
        errors.push(`findings[${i}].${key} is empty`);
      }
    }
    if (!Number.isInteger(finding.line) || /** @type {number} */ (finding.line) < 0) {
      errors.push(`findings[${i}].line must be a non-negative integer`);
    }
  });
  const hasBlocking = v.findings.some(
    (f) =>
      typeof f === "object" && f !== null && /** @type {Finding} */ (f).severity === "blocking",
  );
  if (hasBlocking && v.verdict === "approve") {
    errors.push('verdict is "approve" but there are blocking findings');
  }
  if (!hasBlocking && v.verdict === "request_changes") {
    errors.push('verdict is "request_changes" but no finding is blocking');
  }
  return errors;
}

/**
 * Pull the last ```json fenced block (or a bare JSON object) out of model text.
 * @param {string} text
 * @returns {unknown}
 */
export function extractJson(text) {
  const fences = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n```/g)];
  const candidate = fences.length > 0 ? (fences.at(-1)?.[1] ?? "") : text.trim();
  return JSON.parse(candidate);
}

/**
 * The final result text in a Claude Code execution log (array of SDK messages).
 * @param {unknown} log
 * @returns {string | null}
 */
export function finalResultText(log) {
  if (!Array.isArray(log)) return null;
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const m = log[i];
    if (m && typeof m === "object" && m.type === "result" && typeof m.result === "string") {
      return m.result;
    }
  }
  return null;
}

/**
 * @param {Verdict[]} verdicts
 * @param {string[]} missing  reviewers that produced no valid verdict
 * @returns {{ pass: boolean, markdown: string }}
 */
export function aggregate(verdicts, missing) {
  const blocking = verdicts.flatMap((v) =>
    v.findings
      .filter((f) => f.severity === "blocking")
      .map((f) => ({ ...f, reviewer: v.reviewer })),
  );
  const suggestions = verdicts.flatMap((v) =>
    v.findings
      .filter((f) => f.severity === "suggestion")
      .map((f) => ({ ...f, reviewer: v.reviewer })),
  );
  const pass = missing.length === 0 && blocking.length === 0;
  const out = [
    COMMENT_MARKER,
    `## Agent review: ${pass ? "✅ approved" : "❌ changes required"}`,
    "",
  ];
  for (const v of verdicts) out.push(`- **${v.reviewer}**: ${v.verdict} — ${v.summary}`);
  for (const r of missing) out.push(`- **${r}**: ⚠️ no valid verdict (the review run failed)`);
  /**
   * @param {string} title
   * @param {(Finding & { reviewer: string })[]} list
   */
  const section = (title, list) => {
    if (list.length === 0) return;
    out.push("", `### ${title}`, "");
    for (const f of list) {
      const where = f.line > 0 ? `${f.file}:${f.line}` : f.file;
      out.push(
        `- [ ] **${f.title}** (\`${where}\`, ${f.rule}, ${f.reviewer})`,
        `  ${f.detail.replace(/\n/g, "\n  ")}`,
        `  **Fix:** ${f.fix.replace(/\n/g, "\n  ")}`,
      );
    }
  };
  section("Blocking", blocking);
  section("Suggestions (non-blocking)", suggestions);
  return { pass, markdown: `${out.join("\n")}\n` };
}

function extractCommand() {
  const [reviewer = "", outFile = ""] = process.argv.slice(3);
  /** @type {unknown} */
  let value;
  const structured = process.env.STRUCTURED_OUTPUT;
  if (structured && structured.trim() !== "") {
    value = JSON.parse(structured);
  } else {
    const file = process.env.EXECUTION_FILE ?? "";
    if (!file || !existsSync(file)) throw new Error("No STRUCTURED_OUTPUT and no EXECUTION_FILE");
    const text = finalResultText(JSON.parse(readFileSync(file, "utf8")));
    if (text === null) throw new Error("Execution log has no final result message");
    value = extractJson(text);
  }
  const errors = validateVerdict(value, reviewer);
  if (errors.length > 0)
    throw new Error(`Invalid verdict from ${reviewer}:\n- ${errors.join("\n- ")}`);
  writeFileSync(outFile, `${JSON.stringify(value, null, 2)}\n`);
  console.log(`${reviewer}: ${/** @type {Verdict} */ (value).verdict}`);
}

function aggregateCommand() {
  const [dir = "", commentFile = ""] = process.argv.slice(3);
  /** @type {Verdict[]} */
  const verdicts = [];
  /** @type {string[]} */
  const missing = [];
  const files = existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String) : [];
  for (const reviewer of REVIEWERS) {
    const match = files.find((f) => path.basename(f) === `verdict-${reviewer}.json`);
    if (match === undefined) {
      missing.push(reviewer);
      continue;
    }
    const value = JSON.parse(readFileSync(path.join(dir, match), "utf8"));
    if (validateVerdict(value, reviewer).length > 0) missing.push(reviewer);
    else verdicts.push(value);
  }
  const { pass, markdown } = aggregate(verdicts, missing);
  writeFileSync(commentFile, markdown);
  console.log(markdown);
  if (!pass) process.exit(1);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv[2] === "extract") extractCommand();
    else if (process.argv[2] === "aggregate") aggregateCommand();
    else if (process.argv[2] === "schema") process.stdout.write(JSON.stringify(VERDICT_SCHEMA));
    else throw new Error(`Unknown command: ${process.argv[2] ?? "(none)"}`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
