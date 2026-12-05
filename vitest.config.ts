import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Test-only config (kept separate from the Tauri/Vite dev config). Vitest
// transpiles with esbuild, so type-checking of specs is handled by `tsc`.
//
// GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
// Unit tests must be fast and hermetic: a test that needs more than
// `testTimeout` is doing real I/O or real waiting and belongs in the E2E suite
// (tests/e2e), or should use fake timers.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}", "scripts/**/*.test.mjs"],
    css: false,
    testTimeout: 2_000,
    hookTimeout: 2_000,
    // Leaked mocks are a classic source of order-dependent tests.
    restoreMocks: true,
    clearMocks: true,
    unstubGlobals: true,
    unstubEnvs: true,
    // Shuffle order so hidden inter-test dependencies surface; the seed is
    // printed on failure so a failing order can be replayed.
    sequence: { shuffle: true },
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.{test,spec}.{ts,tsx}",
        "src/**/__tests__/**",
        "src/**/*.d.ts",
        "src/main.tsx",
        "src/vite-env.d.ts",
      ],
      reporter: ["text-summary", "lcov", "json-summary"],
      reportsDirectory: "coverage/frontend",
      // Global floor (ratchet). New code is held to a much stricter bar by the
      // changed-lines check (scripts/ci/diff-coverage.mjs); this only stops the
      // overall number from sliding. Raise these as coverage grows; never lower.
      thresholds: {
        // Baseline measured 2026-12-05: lines 30.59, functions 36.25, branches 71.75.
        lines: 30,
        functions: 36,
        branches: 71,
        statements: 30,
      },
    },
  },
});
