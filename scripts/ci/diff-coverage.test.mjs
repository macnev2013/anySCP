// @vitest-environment node
import path from "node:path";
import { describe, expect, it } from "vitest";
import { evaluate, formatRanges, isMeasuredSource, report } from "./diff-coverage.mjs";
import { normalisePath, parseLcov } from "./lib/lcov.mjs";

const ROOT = path.resolve("/repo");

describe("parseLcov", () => {
  it("reads per-line hit counts relative to the repository root", () => {
    const lcov = [`SF:${path.join(ROOT, "src", "a.ts")}`, "DA:1,3", "DA:2,0", "end_of_record"].join(
      "\n",
    );
    const cov = parseLcov(lcov, ROOT);
    expect([...(cov.get("src/a.ts") ?? [])]).toStrictEqual([
      [1, 3],
      [2, 0],
    ]);
  });

  it("sums hits for a line reported by several records", () => {
    const lcov = "SF:src/x.rs\nDA:5,0\nend_of_record\nSF:src/x.rs\nDA:5,2\nend_of_record\n";
    expect(parseLcov(lcov, ROOT).get("src/x.rs")?.get(5)).toBe(2);
  });

  it("ignores malformed DA lines and DA lines outside a record", () => {
    const cov = parseLcov("DA:1,1\nSF:src/a.ts\nDA:x,1\nDA:3,2\nend_of_record", ROOT);
    expect([...(cov.get("src/a.ts") ?? [])]).toStrictEqual([[3, 2]]);
  });

  it("handles CRLF line endings", () => {
    const cov = parseLcov("SF:src/a.ts\r\nDA:7,1\r\nend_of_record\r\n", ROOT);
    expect(cov.get("src/a.ts")?.get(7)).toBe(1);
  });
});

describe("normalisePath", () => {
  it("turns absolute and relative paths into forward-slash repo paths", () => {
    expect(normalisePath(path.join(ROOT, "src-tauri", "src", "lib.rs"), ROOT)).toBe(
      "src-tauri/src/lib.rs",
    );
    expect(normalisePath("src/a.ts", ROOT)).toBe("src/a.ts");
  });

  it("accepts relative paths written with Windows separators", () => {
    expect(normalisePath("src\\components\\X.tsx", ROOT)).toBe("src/components/X.tsx");
    expect(normalisePath("./src/a.ts", ROOT)).toBe("src/a.ts");
  });
});

describe("isMeasuredSource", () => {
  it.each([
    ["src/lib/x.ts", true],
    ["src/components/X.tsx", true],
    ["src-tauri/src/sftp/mod.rs", true],
    ["src/lib/x.test.ts", false],
    ["src/components/X.spec.tsx", false],
    ["src/hooks/__tests__/use-x.ts", false],
    ["src/vite-env.d.ts", false],
    ["src/styles.css", false],
    ["scripts/ci/guards.mjs", false],
    ["src-tauri/build.rs", false],
  ])("%s -> %s", (file, expected) => {
    expect(isMeasuredSource(file)).toBe(expected);
  });
});

describe("evaluate", () => {
  const coverage = new Map([
    [
      "src/a.ts",
      new Map([
        [1, 1],
        [2, 0],
        [3, 4],
      ]),
    ],
    ["src/a.test.ts", new Map([[1, 0]])],
  ]);

  it("counts only executable added lines in production files", () => {
    const added = new Map([
      ["src/a.ts", new Set([1, 2, 3, 99])],
      ["src/a.test.ts", new Set([1])],
    ]);
    expect(evaluate(added, coverage)).toStrictEqual({
      files: [{ file: "src/a.ts", executable: 3, covered: 2, uncovered: [2] }],
      executable: 3,
      covered: 2,
      percent: (2 / 3) * 100,
    });
  });

  it("reports 100% when no executable production line changed", () => {
    const result = evaluate(new Map([["src/a.ts", new Set([99])]]), coverage);
    expect(result.percent).toBe(100);
    expect(result.files).toStrictEqual([]);
  });

  it("skips files with no coverage data", () => {
    const result = evaluate(new Map([["src/types.ts", new Set([1])]]), coverage);
    expect(result.executable).toBe(0);
  });
});

describe("formatRanges", () => {
  it("collapses consecutive lines into ranges", () => {
    expect(formatRanges([3, 4, 5, 9, 11, 12])).toBe("3-5, 9, 11-12");
  });

  it("returns an empty string for no lines", () => {
    expect(formatRanges([])).toBe("");
  });
});

describe("report", () => {
  it("lists every measured file with its uncovered lines", () => {
    const text = report(
      {
        files: [
          { file: "src/a.ts", executable: 3, covered: 1, uncovered: [2, 3] },
          { file: "src/b.ts", executable: 1, covered: 1, uncovered: [] },
        ],
        executable: 4,
        covered: 2,
        percent: 50,
      },
      90,
    );
    expect(text).toContain("50.0% (2/4, minimum 90%)");
    expect(text).toContain("| `src/a.ts` | 1/3 | 2-3 |");
    expect(text).toContain("| `src/b.ts` | 1/1 | - |");
  });

  it("says so when nothing executable changed", () => {
    expect(report({ files: [], executable: 0, covered: 0, percent: 100 }, 90)).toContain(
      "No executable production lines changed.",
    );
  });
});
