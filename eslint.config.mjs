import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import eslintReact from "@eslint-react/eslint-plugin";
import reactA11y from "eslint-plugin-react-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const appFiles = ["app/**/*.{js,jsx,ts,tsx}"];

export default defineConfig([
  {
    ...js.configs.recommended,
    files: ["**/*.{js,mjs,cjs,jsx}"],
    languageOptions: {
      ...js.configs.recommended.languageOptions,
      globals: { ...globals.node, ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  ...tseslint.configs.recommended,
  {
    files: appFiles,
    extends: [
      eslintReact.configs["recommended-typescript"],
      eslintReact.configs["disable-conflict-eslint-plugin-react-hooks"],
    ],
    languageOptions: {
      parser: tseslint.parser,
      globals: { ...globals.node, ...globals.browser },
      parserOptions: {
        ecmaFeatures: { jsx: true },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: appFiles,
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    files: ["app/**/*.{jsx,tsx}"],
    plugins: { "react-a11y": reactA11y },
    rules: {
      "react-a11y/alt-text": "error",
      "react-a11y/anchor-has-content": "error",
      "react-a11y/aria-props": "error",
      "react-a11y/aria-unsupported-elements": "error",
      "react-a11y/click-events-have-key-events": "error",
      "react-a11y/heading-has-content": "error",
      "react-a11y/html-has-lang": "error",
      "react-a11y/label-has-associated-control": "error",
      "react-a11y/role-has-required-aria-props": "error",
      "react-a11y/role-supports-aria-props": "error",
      "@eslint-react/dom-no-missing-button-type": "error",
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      // TypeScript performs undefined-name checks using its own type environment.
      "no-undef": "off",
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: ["scripts/**/*.{js,mjs,cjs}", "tests/**/*.{js,mjs,cjs}"],
    languageOptions: { globals: globals.node },
  },
  globalIgnores([
    ".next/**",
    ".open-next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "node_modules/**",
    "next-env.d.ts",
    "tests/results/**",
  ]),
]);
