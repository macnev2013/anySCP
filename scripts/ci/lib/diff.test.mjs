// @vitest-environment node
import { describe, expect, it } from "vitest";
import { addedLineEntries, linesByFile, parseAddedLines, parseNameStatus } from "./diff.mjs";

const PATCH = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 111..222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -3,0 +4,2 @@ export function f() {",
  "+const x = 1;",
  "+const y = 2;",
  "@@ -10 +12 @@",
  "-old();",
  "+next();",
  "diff --git a/src/gone.ts b/src/gone.ts",
  "deleted file mode 100644",
  "--- a/src/gone.ts",
  "+++ /dev/null",
  "@@ -1,2 +0,0 @@",
  "-a",
  "-b",
  "diff --git a/src/new.ts b/src/new.ts",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/src/new.ts",
  "@@ -0,0 +1 @@",
  "+hello",
  "",
].join("\n");

describe("parseAddedLines", () => {
  it("maps each file to the new-side line numbers of added lines", () => {
    const added = parseAddedLines(PATCH);
    expect([...(added.get("src/a.ts") ?? [])]).toStrictEqual([4, 5, 12]);
    expect([...(added.get("src/new.ts") ?? [])]).toStrictEqual([1]);
  });

  it("omits deleted files", () => {
    expect(parseAddedLines(PATCH).has("src/gone.ts")).toBe(false);
  });

  it("returns an empty map for an empty diff", () => {
    expect(parseAddedLines("").size).toBe(0);
  });
});

describe("addedLineEntries", () => {
  it("returns file, line and text for every added line in order", () => {
    expect(addedLineEntries(PATCH)).toStrictEqual([
      { file: "src/a.ts", line: 4, text: "const x = 1;" },
      { file: "src/a.ts", line: 5, text: "const y = 2;" },
      { file: "src/a.ts", line: 12, text: "next();" },
      { file: "src/new.ts", line: 1, text: "hello" },
    ]);
  });

  it("advances line numbers over context lines", () => {
    const patch = ["+++ b/x.rs", "@@ -1,3 +1,3 @@", " keep", "-drop", "+add", " keep"].join("\n");
    expect(addedLineEntries(patch)).toStrictEqual([{ file: "x.rs", line: 2, text: "add" }]);
  });
});

describe("linesByFile", () => {
  it("collects added and removed text, attributing deletions to the old path", () => {
    const files = linesByFile(PATCH);
    expect(files.get("src/a.ts")).toStrictEqual({
      added: ["const x = 1;", "const y = 2;", "next();"],
      removed: ["old();"],
    });
    expect(files.get("src/gone.ts")).toStrictEqual({ added: [], removed: ["a", "b"] });
  });
});

describe("parseNameStatus", () => {
  it("parses added, modified, deleted, renamed and type-changed entries", () => {
    const text =
      "A\tsrc/new.ts\nM\tsrc/a.ts\nD\tsrc/old.ts\nR087\tsrc/x.ts\tsrc/y.ts\nT\tsrc/link\n";
    expect(parseNameStatus(text)).toStrictEqual([
      { status: "A", oldPath: "src/new.ts", path: "src/new.ts" },
      { status: "M", oldPath: "src/a.ts", path: "src/a.ts" },
      { status: "D", oldPath: "src/old.ts", path: "src/old.ts" },
      { status: "R", oldPath: "src/x.ts", path: "src/y.ts" },
      { status: "M", oldPath: "src/link", path: "src/link" },
    ]);
  });
});
