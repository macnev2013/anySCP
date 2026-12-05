// @vitest-environment node
import path from "node:path";
import { describe, expect, it } from "vitest";
import { editedFile, formatterFor } from "./format-hook.mjs";

const ROOT = path.resolve("/repo");
const at = (/** @type {string} */ rel) => path.join(ROOT, ...rel.split("/"));

describe("formatterFor", () => {
  it.each([
    ["src/components/X.tsx", "prettier"],
    ["scripts/ci/guards.mjs", "prettier"],
    [".github/workflows/ci.yml", "prettier"],
    ["docs/engineering/TESTING.md", "prettier"],
    ["src-tauri/src/sftp/mod.rs", "rustfmt"],
  ])("%s -> %s", (rel, expected) => {
    expect(formatterFor(at(rel), ROOT)).toBe(expected);
  });

  it.each([
    "src-tauri/tauri.conf.json",
    "pnpm-lock.yaml",
    "eslint-suppressions.json",
    "node_modules/x/index.js",
    "src-tauri/target/debug/build.rs",
    "dist/assets/index.js",
    "app-icon.png",
  ])("leaves %s alone", (rel) => {
    expect(formatterFor(at(rel), ROOT)).toBeNull();
  });

  it("ignores files outside the repository", () => {
    expect(formatterFor(path.resolve("/elsewhere/x.ts"), ROOT)).toBeNull();
  });
});

describe("editedFile", () => {
  it("reads tool_input.file_path from the hook payload", () => {
    expect(editedFile(JSON.stringify({ tool_input: { file_path: "/repo/src/a.ts" } }))).toBe(
      "/repo/src/a.ts",
    );
  });

  it.each(["not json", "{}", JSON.stringify({ tool_input: { file_path: "" } })])(
    "returns null for %j",
    (input) => {
      expect(editedFile(input)).toBeNull();
    },
  );
});
