// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  COMMUNITY_MARKER,
  LABEL_CHANGES,
  LABEL_READY,
  REPORT_SCHEMA,
  composeComment,
  findSecrets,
  validateReport,
} from "./community.mjs";

const report = {
  overview: "Keeps file times on copy.",
  implementation: "Adds `FileTimes`.",
  fixes: "1. Use `checked_add`.",
  testing: "E2E covers all four paths.",
  merge_notes: "Merge after the fix.",
};

describe("validateReport", () => {
  it("accepts a complete report", () => {
    expect(validateReport(report)).toStrictEqual([]);
  });

  it("names empty, missing and unexpected fields", () => {
    expect(validateReport({ ...report, fixes: "  ", extra: "x" })).toStrictEqual([
      'unexpected key "extra"',
      "fixes is empty",
    ]);
    const withoutTesting = { ...report };
    delete withoutTesting.testing;
    expect(validateReport(withoutTesting)).toStrictEqual(["testing is empty"]);
  });

  it("rejects non-objects", () => {
    expect(validateReport(null)).toStrictEqual(["report is not a JSON object"]);
    expect(validateReport([])).toStrictEqual(["report is not a JSON object"]);
  });

  it("schema requires exactly the report fields", () => {
    expect(REPORT_SCHEMA.required).toStrictEqual(Object.keys(report));
    expect(REPORT_SCHEMA.additionalProperties).toBe(false);
  });
});

describe("findSecrets", () => {
  const token = "sk-ant-oat01-abcdefghijklmnop";
  const key =
    "-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEAxyzxyzxyzxyz\n-----END RSA PRIVATE KEY-----";

  it("finds a secret value, in plain or base64 form", () => {
    expect(findSecrets(`leak: ${token}`, { TOKEN: token })).toStrictEqual(["TOKEN"]);
    const b64 = Buffer.from(token).toString("base64");
    expect(findSecrets(`leak: ${b64}`, { TOKEN: token })).toStrictEqual(["TOKEN"]);
  });

  it("finds one line of a multi-line key, but not its PEM armour", () => {
    expect(findSecrets("MIIEpAIBAAKCAQEAxyzxyzxyzxyz", { KEY: key })).toStrictEqual(["KEY"]);
    expect(findSecrets("-----BEGIN RSA PRIVATE KEY-----", { KEY: key })).toStrictEqual([]);
  });

  it("ignores empty and short values", () => {
    expect(findSecrets("abc 1234", { EMPTY: "", UNSET: undefined, SHORT: "1234" })).toStrictEqual(
      [],
    );
  });
});

describe("composeComment", () => {
  const findingsMarkdown = "<!-- agent-review -->\n## Agent review: ❌ changes required\n\n- x";

  it("marks a passing PR ready for a maintainer, never auto-merged", () => {
    const c = composeComment({ pass: true, findingsMarkdown, report });
    expect(c.startsWith(`${COMMUNITY_MARKER}\n`)).toBe(true);
    expect(c).toContain("✅ ready for a maintainer to merge");
    expect(c).toContain(LABEL_READY);
    expect(c).toContain("never merge automatically");
  });

  it("marks a failing PR as changes requested and includes every report section", () => {
    const c = composeComment({ pass: false, findingsMarkdown, report });
    expect(c).toContain("❌ changes requested");
    expect(c).toContain(LABEL_CHANGES);
    for (const text of Object.values(report)) expect(c).toContain(text);
    for (const heading of [
      "### What this PR does",
      "### How it is implemented",
      "### Required fixes",
      "### Testing",
      "### Notes for the maintainer",
    ]) {
      expect(c).toContain(heading);
    }
  });

  it("embeds the findings without the agent-review marker, so fixers never mistake it for theirs", () => {
    const c = composeComment({ pass: false, findingsMarkdown, report });
    expect(c).not.toContain("<!-- agent-review -->");
    expect(c).toContain("#### Agent review: ❌ changes required");
    expect(c).toContain("- x");
  });

  it("still posts the findings when the written report is missing", () => {
    const c = composeComment({ pass: false, findingsMarkdown, report: null });
    expect(c).toContain("could not be produced");
    expect(c).toContain("- x");
    expect(c).not.toContain("### What this PR does");
  });
});
