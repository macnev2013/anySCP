// Mutation testing for the frontend. CI runs it only on the lines a PR changed
// (scripts/ci/mutation-targets.mjs), so it stays fast and judges new tests only.
//
// A surviving mutant means a test suite that would not notice a bug in that
// line: strengthen the assertions until the mutant is killed.
//
// GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
export default {
  // pnpm does not hoist plugins, so Stryker's auto-discovery cannot see them.
  plugins: ["@stryker-mutator/vitest-runner", "@stryker-mutator/typescript-checker"],
  testRunner: "vitest",
  vitest: { configFile: "vitest.config.ts", related: true },
  checkers: ["typescript"],
  tsconfigFile: "tsconfig.json",
  typescriptChecker: { prioritizePerformanceOverAccuracy: true },
  coverageAnalysis: "perTest",
  ignoreStatic: true,
  // No "progress" reporter: it crashes without a TTY (CI, agents).
  reporters: ["clear-text", "html", "json"],
  htmlReporter: { fileName: "reports/mutation/index.html" },
  jsonReporter: { fileName: "reports/mutation/mutation.json" },
  tempDirName: ".stryker-tmp",
  cleanTempDir: "always",
  timeoutMS: 5000,
  thresholds: { high: 95, low: 85, break: 85 },
};
