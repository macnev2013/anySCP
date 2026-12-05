// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  MAX_CHANGED_LINES,
  checkAddedLines,
  checkRustExpectReasons,
  checkSize,
  checkSuppressions,
  checkTestCounts,
  countTests,
  formatViolation,
  partition,
} from "./guards.mjs";

/**
 * @param {string} file
 * @param {string} text
 */
const rulesFor = (file, text) => checkAddedLines([{ file, line: 7, text }]).map((v) => v.rule);

describe("checkAddedLines", () => {
  it.each([
    ["src/a.test.ts", "  it.only('x', () => {", "focused-or-skipped-test"],
    ["src/a.test.ts", "describe.skip('x', () => {", "focused-or-skipped-test"],
    ["src/a.test.ts", "test.todo('later')", "focused-or-skipped-test"],
    ["src/__tests__/a.ts", "xit('x', () => {})", "focused-or-skipped-test"],
    ["src-tauri/src/sftp/mod.rs", "    #[ignore]", "ignored-rust-test"],
    ["src-tauri/src/sftp/mod.rs", '#[ignore = "slow"]', "ignored-rust-test"],
    ["src/a.ts", "// eslint-disable-next-line no-console", "lint-suppression"],
    ["src/a.ts", "// @ts-ignore", "lint-suppression"],
    ["src/a.ts", "// @ts-expect-error wrong types upstream", "ts-expect-error-in-source"],
    ["src/a.ts", "const x = y as unknown as Foo;", "type-escape-hatch"],
    ["src/a.ts", "function f(x: any) {}", "type-escape-hatch"],
    ["src/a.ts", "const z = w as any;", "type-escape-hatch"],
    ["src-tauri/src/lib.rs", "#[allow(dead_code)]", "rust-allow-attribute"],
    ["src-tauri/src/lib.rs", "#![allow(clippy::all)]", "rust-allow-attribute"],
    ["src/a.test.ts", "expect(result).toBeTruthy();", "weak-assertion"],
    ["src/a.test.ts", "expect(result).toBeDefined();", "weak-assertion"],
    ["src/a.test.ts", "expect(spy).toHaveBeenCalled();", "weak-assertion"],
    ["src/a.test.ts", "expect(true).toBe(true);", "weak-assertion"],
    ["src/a.test.ts", "expect(fn).toHaveBeenCalledWith(expect.anything());", "weak-assertion"],
    ["src-tauri/src/lib.rs", "    assert!(result.is_ok());", "weak-rust-assertion"],
    ["src-tauri/src/lib.rs", "assert!(true);", "weak-rust-assertion"],
    ["src/a.ts", "// TODO: handle errors", "untracked-todo"],
    ["src-tauri/src/lib.rs", "// FIXME later", "untracked-todo"],
    ["src/a.ts", "console.log(value);", "debug-leftover"],
    ["src/a.ts", "debugger;", "debug-leftover"],
    ["src-tauri/src/lib.rs", "let v = dbg!(x);", "debug-leftover"],
  ])("%s: %s -> %s", (file, text, rule) => {
    expect(rulesFor(file, text)).toContain(rule);
  });

  it.each([
    ["src/a.test.ts", "it('runs', () => {"],
    ["src/a.test.ts", "expect(result).toBe(3);"],
    ["src/a.test.ts", "expect(spy).toHaveBeenCalledWith('a', 1);"],
    ["src/a.test.ts", "expect(spy).toHaveBeenCalledTimes(2);"],
    ["src/a.test.ts", "// @ts-expect-error testing invalid input on purpose"],
    ["src/a.ts", "const skipList = items.filter((i) => i.only);"],
    ["src/a.ts", "// TODO(ANY-42): batch these requests"],
    ["src/a.ts", "console.error('failed', err);"],
    ["src/a.ts", "const x: unknown = parse(input);"],
    ["src/a.ts", "const many = 'company';"],
    ["src-tauri/src/lib.rs", "assert_eq!(result, Ok(3));"],
    [
      "src-tauri/src/lib.rs",
      '#[expect(clippy::cast_possible_truncation, reason = "bounded by MAX")]',
    ],
    ["src-tauri/src/lib.rs", "// ignore the first line of output"],
    ["scripts/ci/guards.mjs", "console.log(text); // TODO and eslint-disable"],
    ["docs/engineering/TESTING.md", "Never use it.only or toBeTruthy()"],
  ])("allows %s: %s", (file, text) => {
    expect(rulesFor(file, text)).toStrictEqual([]);
  });

  it("reports file, line and whether the rule can be waived", () => {
    const [v] = checkAddedLines([{ file: "src/a.test.ts", line: 12, text: "it.only('x')" }]);
    expect(v).toStrictEqual({
      rule: "focused-or-skipped-test",
      file: "src/a.test.ts",
      line: 12,
      message: expect.stringContaining("focused, skipped or todo"),
      overridable: false,
    });
  });
});

describe("checkRustExpectReasons", () => {
  const file = "src-tauri/src/lib.rs";

  it("accepts a multi-line expect attribute whose reason is on a later line", () => {
    const text = [
      "fn a() {}",
      "#[expect(",
      "    clippy::cast_possible_truncation,",
      '    reason = "progress percent is clamped to 0..=100"',
      ")]",
      "fn b() {}",
    ].join("\n");
    expect(checkRustExpectReasons(file, text, new Set([2]))).toStrictEqual([]);
  });

  it("flags an added expect attribute without a reason", () => {
    const text = "fn a() {}\n#[expect(clippy::unwrap_used)]\nfn b() {}";
    expect(
      checkRustExpectReasons(file, text, new Set([2])).map((v) => [v.rule, v.line]),
    ).toStrictEqual([["rust-expect-without-reason", 2]]);
  });

  it("flags a reason that is too short to explain anything", () => {
    const text = '#[expect(clippy::unwrap_used, reason = "ok")]';
    expect(checkRustExpectReasons(file, text, new Set([1]))).toHaveLength(1);
  });

  it("ignores pre-existing attributes on unchanged lines", () => {
    const text = "#[expect(clippy::unwrap_used)]\nfn b() {}";
    expect(checkRustExpectReasons(file, text, new Set([2]))).toStrictEqual([]);
  });
});

describe("countTests", () => {
  it("counts TypeScript test cases, including it.each, and expect calls", () => {
    const ts = [
      "describe('x', () => {",
      "  it('a', () => { expect(1).toBe(1); expect(2).toBe(2); });",
      "  test('b', async () => { expect.assertions(1); });",
      "  it.each([[1], [2]])('c %s', (n) => { expect(n).toBeGreaterThan(0); });",
      "});",
    ].join("\n");
    expect(countTests(new Map([["src/x.test.ts", ts]]))).toStrictEqual({ tests: 3, assertions: 4 });
  });

  it("counts Rust tests and assertion macros", () => {
    const rs = [
      "#[test]",
      "fn a() { assert_eq!(1, 1); assert!(x); }",
      "#[tokio::test]",
      "async fn b() { assert_ne!(1, 2); }",
    ].join("\n");
    expect(countTests(new Map([["src-tauri/src/lib.rs", rs]]))).toStrictEqual({
      tests: 2,
      assertions: 3,
    });
  });

  it("ignores production TypeScript files", () => {
    expect(countTests(new Map([["src/x.ts", "it('a', () => expect(1))"]]))).toStrictEqual({
      tests: 0,
      assertions: 0,
    });
  });
});

describe("checkTestCounts", () => {
  it("flags removed tests and removed assertions separately", () => {
    const rules = checkTestCounts({ tests: 10, assertions: 30 }, { tests: 9, assertions: 25 }).map(
      (v) => v.rule,
    );
    expect(rules).toStrictEqual(["tests-removed", "assertions-removed"]);
  });

  it("passes when counts stay the same or grow", () => {
    expect(
      checkTestCounts({ tests: 10, assertions: 30 }, { tests: 10, assertions: 31 }),
    ).toStrictEqual([]);
  });
});

describe("checkSuppressions", () => {
  const base = { "src/a.ts": { "no-console": { count: 2 } } };

  it("flags a grown count and a brand-new entry", () => {
    const head = {
      "src/a.ts": { "no-console": { count: 3 } },
      "src/b.ts": { eqeqeq: { count: 1 } },
    };
    expect(checkSuppressions(base, head).map((v) => v.file)).toStrictEqual([
      "src/a.ts",
      "src/b.ts",
    ]);
  });

  it("allows the baseline to shrink or disappear", () => {
    expect(checkSuppressions(base, { "src/a.ts": { "no-console": { count: 1 } } })).toStrictEqual(
      [],
    );
    expect(checkSuppressions(base, {})).toStrictEqual([]);
    expect(checkSuppressions(base, null)).toStrictEqual([]);
  });

  it("treats a brand-new baseline as one overridable policy change, not as growth", () => {
    const head = { "src/a.ts": { eqeqeq: { count: 4 } }, "src/b.ts": { eqeqeq: { count: 1 } } };
    expect(checkSuppressions(null, head).map((v) => [v.rule, v.file, v.overridable])).toStrictEqual(
      [["suppressions-introduced", "eslint-suppressions.json", true]],
    );
  });

  it("accepts an empty new baseline, or none at all", () => {
    expect(checkSuppressions(null, {})).toStrictEqual([]);
    expect(checkSuppressions(null, null)).toStrictEqual([]);
  });
});

describe("checkSize", () => {
  /** @param {number} n */
  const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i}`);

  it("flags a PR over the limit", () => {
    const files = new Map([["src/a.ts", { added: lines(MAX_CHANGED_LINES), removed: lines(1) }]]);
    expect(checkSize(files).map((v) => v.rule)).toStrictEqual(["pr-too-large"]);
  });

  it("does not count lockfiles or generated files", () => {
    const files = new Map([
      ["pnpm-lock.yaml", { added: lines(5000), removed: [] }],
      ["src-tauri/Cargo.lock", { added: lines(5000), removed: [] }],
      ["src-tauri/gen/schemas/x.json", { added: lines(5000), removed: [] }],
      ["src/a.ts", { added: lines(MAX_CHANGED_LINES), removed: [] }],
    ]);
    expect(checkSize(files)).toStrictEqual([]);
  });
});

describe("partition", () => {
  const hard = { rule: "focused-or-skipped-test", message: "m", overridable: false };
  const soft = { rule: "pr-too-large", message: "m", overridable: true };

  it("blocks everything without human approval", () => {
    expect(partition([hard, soft], false)).toStrictEqual({ blocking: [hard, soft], waived: [] });
  });

  it("waives only overridable violations with human approval", () => {
    expect(partition([hard, soft], true)).toStrictEqual({ blocking: [hard], waived: [soft] });
  });
});

describe("formatViolation", () => {
  it("includes the rule, location and message", () => {
    expect(
      formatViolation({
        rule: "r",
        file: "src/a.ts",
        line: 3,
        message: "fix it",
        overridable: true,
      }),
    ).toBe("[r] src/a.ts:3: fix it");
    expect(formatViolation({ rule: "r", message: "fix it", overridable: true })).toBe("[r] fix it");
  });
});
