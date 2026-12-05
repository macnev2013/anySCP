#!/usr/bin/env node
// Claude Code PostToolUse hook: format a file right after an agent edits it, so
// formatting never costs a CI round-trip. Never fails the edit: any problem is
// reported on stderr and the hook exits 0.
//
// GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

const PRETTIER_EXT = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".json",
  ".css",
  ".md",
  ".yml",
  ".yaml",
]);

/**
 * Which formatter (if any) applies to a file inside the repository.
 * @param {string} file  absolute path
 * @param {string} root  repository root
 * @returns {"prettier" | "rustfmt" | null}
 */
export function formatterFor(file, root) {
  const rel = path.relative(root, file).split(path.sep).join("/");
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  if (/(^|\/)(node_modules|dist|target|coverage|reports)\//.test(rel)) return null;
  if (rel === "pnpm-lock.yaml" || rel === "eslint-suppressions.json") return null;
  const ext = path.extname(rel);
  if (ext === ".rs" && rel.startsWith("src-tauri/")) return "rustfmt";
  if (PRETTIER_EXT.has(ext) && !rel.startsWith("src-tauri/")) return "prettier";
  return null;
}

/**
 * @param {string} input  hook payload (JSON on stdin)
 * @returns {string | null}
 */
export function editedFile(input) {
  try {
    const payload = JSON.parse(input);
    const file = payload?.tool_input?.file_path;
    return typeof file === "string" && file !== "" ? file : null;
  } catch {
    return null;
  }
}

async function main() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  const file = editedFile(input);
  if (file === null) return;
  const root = process.cwd();
  const formatter = formatterFor(path.resolve(root, file), root);
  try {
    if (formatter === "prettier") {
      // Run Prettier's entry point with this Node directly: no shell, so a
      // file name can never be interpreted as a command.
      const prettier = path.join(root, "node_modules", "prettier", "bin", "prettier.cjs");
      execFileSync(process.execPath, [prettier, "--write", "--log-level", "warn", "--", file], {
        stdio: ["ignore", "ignore", "inherit"],
      });
    } else if (formatter === "rustfmt") {
      execFileSync("rustfmt", ["--edition", "2021", file], {
        stdio: ["ignore", "ignore", "inherit"],
      });
    }
  } catch (err) {
    console.error(
      `format-hook: could not format ${file}: ${err instanceof Error ? err.message : err}`,
    );
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {});
}
