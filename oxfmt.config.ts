import { defineConfig } from "oxfmt";

export default defineConfig({
  printWidth: 100,
  tabWidth: 2,
  useTabs: false,
  endOfLine: "lf",
  semi: true,
  singleQuote: false,
  trailingComma: "all",
  insertFinalNewline: true,
  sortPackageJson: {
    sortScripts: true,
  },
  ignorePatterns: [
    "node_modules/**",
    // Skipped by the CI `changes` filter, so `check` must never read them: a push touching only
    // these runs no check, and a mistake in one would fail the next unrelated push.
    "README.md",
    "AGENTS.md",
    "CLAUDE.md",
    ".agents/**",
    ".zed/**",
    ".vscode/**",
    ".github/dependabot.yml",
  ],
});
