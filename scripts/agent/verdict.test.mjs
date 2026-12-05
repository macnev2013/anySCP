// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  COMMENT_MARKER,
  aggregate,
  extractJson,
  finalResultText,
  validateVerdict,
} from "./verdict.mjs";

const blocking = {
  severity: "blocking",
  rule: "TEST-2",
  file: "src/lib/x.ts",
  line: 12,
  title: "Retry path untested",
  detail: "No test exercises the third retry.",
  fix: "Add a test with three consecutive failures.",
};
const suggestion = { ...blocking, severity: "suggestion", rule: "STD-TS-4", line: 0 };

/** @param {Record<string, unknown>} overrides */
const verdict = (overrides = {}) => ({
  reviewer: "tests",
  verdict: "request_changes",
  summary: "One gap.",
  findings: [blocking],
  ...overrides,
});

describe("validateVerdict", () => {
  it("accepts a consistent verdict", () => {
    expect(validateVerdict(verdict(), "tests")).toStrictEqual([]);
    expect(
      validateVerdict(verdict({ verdict: "approve", findings: [suggestion] }), "tests"),
    ).toStrictEqual([]);
  });

  it("rejects approve with a blocking finding, and request_changes without one", () => {
    expect(validateVerdict(verdict({ verdict: "approve" }), "tests")).toStrictEqual([
      'verdict is "approve" but there are blocking findings',
    ]);
    expect(validateVerdict(verdict({ findings: [suggestion] }), "tests")).toStrictEqual([
      'verdict is "request_changes" but no finding is blocking',
    ]);
  });

  it("rejects a verdict from the wrong reviewer", () => {
    expect(validateVerdict(verdict(), "standards")).toStrictEqual([
      'reviewer is "tests", expected "standards"',
    ]);
  });

  it("rejects malformed findings and unknown keys", () => {
    const errors = validateVerdict(
      verdict({ extra: 1, findings: [{ ...blocking, line: -1, fix: " ", severity: "nit" }] }),
      "tests",
    );
    expect(errors).toStrictEqual([
      'unexpected key "extra"',
      'findings[0].severity must be "blocking" or "suggestion"',
      "findings[0].fix is empty",
      "findings[0].line must be a non-negative integer",
      'verdict is "request_changes" but no finding is blocking',
    ]);
  });

  it.each([null, [], "approve", 3])("rejects non-object %j", (value) => {
    expect(validateVerdict(value, "tests")).toStrictEqual(["verdict is not a JSON object"]);
  });

  it("rejects an empty summary and a non-array findings list", () => {
    expect(validateVerdict(verdict({ summary: "  ", findings: "none" }), "tests")).toStrictEqual([
      "summary is empty",
      "findings must be an array",
    ]);
  });
});

describe("extractJson", () => {
  it("takes the last fenced JSON block", () => {
    const text = 'Draft:\n```json\n{"a":1}\n```\nFinal:\n```json\n{"a":2}\n```\n';
    expect(extractJson(text)).toStrictEqual({ a: 2 });
  });

  it("parses bare JSON", () => {
    expect(extractJson('  {"verdict":"approve"}  ')).toStrictEqual({ verdict: "approve" });
  });

  it("throws on text without JSON", () => {
    expect(() => extractJson("I approve.")).toThrow(SyntaxError);
  });
});

describe("finalResultText", () => {
  it("returns the last result message", () => {
    const log = [
      { type: "result", result: "first" },
      { type: "assistant", message: {} },
      { type: "result", result: "last" },
    ];
    expect(finalResultText(log)).toBe("last");
  });

  it("returns null when there is no result", () => {
    expect(finalResultText([{ type: "assistant" }])).toBeNull();
    expect(finalResultText({ type: "result" })).toBeNull();
  });
});

describe("aggregate", () => {
  const approve = (/** @type {string} */ reviewer) => ({
    reviewer,
    verdict: "approve",
    summary: "Looks right.",
    findings: [],
  });

  it("passes when every reviewer approves", () => {
    const { pass, markdown } = aggregate(
      [approve("correctness"), approve("tests"), approve("standards")],
      [],
    );
    expect(pass).toBe(true);
    expect(markdown.startsWith(`${COMMENT_MARKER}\n## Agent review: ✅ approved`)).toBe(true);
  });

  it("fails on any blocking finding and lists it with location, rule and fix", () => {
    const { pass, markdown } = aggregate(
      [approve("correctness"), verdict(), approve("standards")],
      [],
    );
    expect(pass).toBe(false);
    expect(markdown).toContain("### Blocking");
    expect(markdown).toContain("- [ ] **Retry path untested** (`src/lib/x.ts:12`, TEST-2, tests)");
    expect(markdown).toContain("**Fix:** Add a test with three consecutive failures.");
  });

  it("fails when a reviewer produced no verdict", () => {
    const { pass, markdown } = aggregate([approve("correctness"), approve("tests")], ["standards"]);
    expect(pass).toBe(false);
    expect(markdown).toContain("**standards**: ⚠️ no valid verdict");
  });

  it("passes with suggestions only, listing them as non-blocking without a line number", () => {
    const { pass, markdown } = aggregate(
      [
        approve("correctness"),
        { ...approve("tests"), findings: [suggestion] },
        approve("standards"),
      ],
      [],
    );
    expect(pass).toBe(true);
    expect(markdown).toContain("### Suggestions (non-blocking)");
    expect(markdown).toContain("(`src/lib/x.ts`, STD-TS-4, tests)");
    expect(markdown).not.toContain("### Blocking");
  });
});
