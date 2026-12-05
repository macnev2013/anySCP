// Strict lint policy for the anySCP frontend and tooling.
//
// GUARDRAIL FILE: changes here need human approval (docs/engineering/REVIEW.md).
// Pre-existing violations live in eslint-suppressions.json and may only shrink:
// new code must pass every rule below. Never add to the suppressions file by
// hand (CI rejects growth); fix the code instead. `pnpm lint:prune` drops
// entries that have been fixed.
import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

const APP_FILES = ["src/**/*.{ts,tsx}"];
const TEST_FILES = ["src/**/*.{test,spec}.{ts,tsx}", "src/**/__tests__/**"];
const TOOLING_FILES = ["scripts/**/*.mjs", "*.config.{js,mjs}"];

/** Scope a list of shared configs to the given files. */
const scoped = (configs, files) => configs.map((config) => ({ ...config, files }));

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "src-tauri/**",
      "tests/**",
      "coverage/**",
      "reports/**",
      ".stryker-tmp/**",
      "vite.config.ts",
      "vitest.config.ts",
      "vitest.setup.ts",
    ],
  },
  {
    linterOptions: {
      // A disable comment that no longer suppresses anything is an error.
      reportUnusedDisableDirectives: "error",
      reportUnusedInlineConfigs: "error",
    },
  },

  // ── Application code: TypeScript, fully type-aware ─────────────────────────
  ...scoped(
    [
      js.configs.recommended,
      ...tseslint.configs.strictTypeChecked,
      ...tseslint.configs.stylisticTypeChecked,
    ],
    APP_FILES,
  ),
  {
    files: APP_FILES,
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-hooks/exhaustive-deps": "error",
      "react-refresh/only-export-components": ["error", { allowConstantExport: true }],

      // Type safety: no escape hatches.
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/ban-ts-comment": [
        "error",
        {
          "ts-expect-error": "allow-with-description",
          "ts-ignore": true,
          "ts-nocheck": true,
          minimumDescriptionLength: 10,
        },
      ],
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      // `onClick={() => setOpen(false)}` is idiomatic React; still flags void in
      // non-arrow positions such as `return voidFn()` or `const x = voidFn()`.
      "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        { allowNumber: true, allowBoolean: false, allowNullish: false, allowAny: false },
      ],
      // Arrow no-ops (`() => {}`) are legitimate default callbacks; named empty
      // functions and methods are not.
      "@typescript-eslint/no-empty-function": ["error", { allow: ["arrowFunctions"] }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "all" },
      ],

      // Hygiene.
      "no-console": ["error", { allow: ["warn", "error"] }],
      "no-debugger": "error",
      eqeqeq: ["error", "always"],
      "no-implicit-coercion": "error",
      "prefer-const": "error",
      "no-param-reassign": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name='only'][callee.object.name=/^(it|test|describe)$/]",
          message: "Focused tests (.only) must not be committed.",
        },
        {
          selector:
            "CallExpression[callee.property.name='skip'][callee.object.name=/^(it|test|describe)$/]",
          message:
            "Skipped tests must not be committed. Fix or delete the test, and track the gap in Linear.",
        },
      ],
      "max-depth": ["error", 4],
      complexity: ["error", 20],
    },
  },
  {
    // Tests may use non-null assertions on values they just asserted on, and
    // test helpers may be loosely typed against library internals.
    files: TEST_FILES,
    rules: {
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/unbound-method": "off",
      complexity: "off",
    },
  },

  // ── Tooling: plain ESM JavaScript run by Node ──────────────────────────────
  ...scoped([js.configs.recommended], TOOLING_FILES),
  {
    files: TOOLING_FILES,
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: globals.node },
    rules: {
      eqeqeq: ["error", "always"],
      "prefer-const": "error",
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "all" }],
    },
  },
);
