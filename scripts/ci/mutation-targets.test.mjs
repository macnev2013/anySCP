// @vitest-environment node
import { describe, expect, it } from "vitest";
import { mutationTargets, toRanges } from "./mutation-targets.mjs";

describe("toRanges", () => {
  it("merges consecutive and duplicate lines, regardless of input order", () => {
    expect(toRanges([9, 3, 4, 5, 5, 12, 11])).toStrictEqual([
      [3, 5],
      [9, 9],
      [11, 12],
    ]);
  });

  it("returns no ranges for no lines", () => {
    expect(toRanges([])).toStrictEqual([]);
  });
});

describe("mutationTargets", () => {
  it("targets changed line ranges of production TypeScript only", () => {
    const added = new Map([
      ["src/lib/b.ts", new Set([20, 21, 30])],
      ["src/lib/a.tsx", new Set([1])],
      ["src/lib/a.test.ts", new Set([1, 2])],
      ["src-tauri/src/lib.rs", new Set([5])],
      ["src/vite-env.d.ts", new Set([1])],
    ]);
    expect(mutationTargets(added)).toStrictEqual([
      "src/lib/a.tsx:1-1",
      "src/lib/b.ts:20-21",
      "src/lib/b.ts:30-30",
    ]);
  });

  it("returns nothing when only tests changed", () => {
    expect(mutationTargets(new Map([["src/x.test.ts", new Set([1])]]))).toStrictEqual([]);
  });
});
