// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  guardrailReason,
  maintainerApproved,
  maintainerRequestedChanges,
  touchedGuardrails,
} from "./guardrails.mjs";

describe("guardrailReason", () => {
  it.each([
    ".github/workflows/ci.yml",
    ".claude/settings.json",
    "CLAUDE.md",
    "docs/engineering/REVIEW.md",
    "scripts/ci/guards.mjs",
    "eslint.config.js",
    "vitest.config.ts",
    "tsconfig.json",
    "tsconfig.node.json",
    ".prettierrc.json",
    "package.json",
    "pnpm-lock.yaml",
    "src-tauri/Cargo.toml",
    "src-tauri/Cargo.lock",
    "src-tauri/clippy.toml",
    "src-tauri/.config/nextest.toml",
    "src-tauri/capabilities/default.json",
    "src-tauri/tauri.conf.json",
    "tests/e2e/wdio.conf.ts",
    "tests/scp-server/Dockerfile",
    "Makefile",
  ])("guards %s", (file) => {
    expect(guardrailReason(file)).not.toBeNull();
  });

  it.each([
    "src/components/X.tsx",
    "src/lib/x.test.ts",
    "src-tauri/src/sftp/mod.rs",
    "tests/e2e/specs/sftp.spec.ts",
    "README.md",
    "eslint-suppressions.json",
    "docs/user-guide.md",
    "src/CLAUDE.md",
  ])("does not guard %s", (file) => {
    expect(guardrailReason(file)).toBeNull();
  });
});

describe("touchedGuardrails", () => {
  it("returns each guarded file with the reason it is guarded", () => {
    expect(touchedGuardrails(["src/a.ts", "package.json", "CLAUDE.md"])).toStrictEqual([
      { file: "package.json", why: "frontend dependencies" },
      { file: "CLAUDE.md", why: "agent instructions" },
    ]);
  });
});

describe("maintainerApproved", () => {
  const head = "abc";
  /**
   * @param {string} login @param {string} state @param {string} [commit] @param {string} [type]
   */
  const review = (login, state, commit = head, type = "User") => ({
    state,
    commit_id: commit,
    user: { login, type },
  });

  it("accepts an approval of the head commit by a maintainer", () => {
    expect(maintainerApproved([review("Owner", "APPROVED")], head, ["owner"], "bot[bot]")).toBe(
      true,
    );
  });

  it("ignores approvals of an older commit", () => {
    expect(maintainerApproved([review("owner", "APPROVED", "old")], head, ["owner"], "x")).toBe(
      false,
    );
  });

  it("ignores approvals from non-maintainers and bots", () => {
    const reviews = [review("someone", "APPROVED"), review("owner", "APPROVED", head, "Bot")];
    expect(maintainerApproved(reviews, head, ["owner"], "x")).toBe(false);
  });

  it("does not let the PR author approve their own guardrail change", () => {
    expect(maintainerApproved([review("owner", "APPROVED")], head, ["owner"], "owner")).toBe(false);
  });

  it("uses the maintainer's latest decision, skipping plain comments", () => {
    const changed = [review("owner", "APPROVED"), review("owner", "CHANGES_REQUESTED")];
    expect(maintainerApproved(changed, head, ["owner"], "x")).toBe(false);
    const commented = [review("owner", "APPROVED"), review("owner", "COMMENTED")];
    expect(maintainerApproved(commented, head, ["owner"], "x")).toBe(true);
  });

  it("ignores reviews whose user was deleted", () => {
    expect(
      maintainerApproved(
        [{ state: "APPROVED", commit_id: head, user: null }],
        head,
        ["owner"],
        "x",
      ),
    ).toBe(false);
  });
});

describe("maintainerRequestedChanges", () => {
  /** @param {string} login @param {string} state @param {string} [type] */
  const review = (login, state, type = "User") => ({
    state,
    commit_id: "any",
    user: { login, type },
  });

  it("blocks while a maintainer's latest decision is a change request", () => {
    expect(maintainerRequestedChanges([review("Owner", "CHANGES_REQUESTED")], ["owner"])).toBe(
      true,
    );
  });

  it("unblocks once that maintainer approves or the review is dismissed", () => {
    const approved = [review("owner", "CHANGES_REQUESTED"), review("owner", "APPROVED")];
    expect(maintainerRequestedChanges(approved, ["owner"])).toBe(false);
    const dismissed = [review("owner", "CHANGES_REQUESTED"), review("owner", "DISMISSED")];
    expect(maintainerRequestedChanges(dismissed, ["owner"])).toBe(false);
  });

  it("is not undone by a later plain comment", () => {
    const reviews = [review("owner", "CHANGES_REQUESTED"), review("owner", "COMMENTED")];
    expect(maintainerRequestedChanges(reviews, ["owner"])).toBe(true);
  });

  it("ignores non-maintainers, bots and deleted users", () => {
    const reviews = [
      review("someone", "CHANGES_REQUESTED"),
      review("owner", "CHANGES_REQUESTED", "Bot"),
      { state: "CHANGES_REQUESTED", commit_id: "any", user: null },
    ];
    expect(maintainerRequestedChanges(reviews, ["owner"])).toBe(false);
  });
});
