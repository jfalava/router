import { fileURLToPath } from "node:url";

import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";
import type { DummyRuleMap, OxlintConfig } from "oxlint";

// @cloudflare/oxlint-config is the base. `options` is root-only, so it is added back below.
const { options: presetOptions, ...preset } = cloudflare;

// The anti-slop rules the preset does not carry. An absolute path resolves the same from any
// config that spreads this one.
const antiSlop = fileURLToPath(import.meta.resolve("@jfalava/ts-standard/oxlint"));

// The preset turns on oxlint's `react` plugin, whose rules assume React and report other code.
// This package does not list `react`, so it drops the plugin; a React package keeps it and turns
// `jsx-a11y/label-has-associated-control` back on, as examples/workspace/web does.
const plugins: NonNullable<OxlintConfig["plugins"]> = [
  ...(preset.plugins ?? []),
  "typescript",
  "unicorn",
  "oxc",
  "import",
];

const antiSlopRules: DummyRuleMap = {
  "anti-slop/no-module-mocking": "error",
  "anti-slop/require-safety-comment-for-type-assertion": "error",
};

// Preset rules turned off for good, each with its reason.
const policyRules: DummyRuleMap = {
  // Taste: `T[]` and `Array<T>` are both fine.
  "typescript/array-type": "off",
  // It reads only React's `htmlFor` and reports Solid's `<label for>`.
  "jsx-a11y/label-has-associated-control": "off",
};

// Rules that fail when first turned on go here as `"<rule>": "off", // <findings>` until each
// finding is fixed or disabled at its line with a reason. The map ends empty.
const pendingRules: DummyRuleMap = {};

// `bun run lint` passes `--type-aware --type-check`; the default export sets them too.
export default defineConfig({
  ...preset,
  plugins: plugins.filter(
    (plugin, index) => plugin !== "react" && plugins.indexOf(plugin) === index,
  ),
  jsPlugins: [...(preset.jsPlugins ?? []), { name: "anti-slop", specifier: antiSlop }],
  // The preset turns oxlint's correctness category off.
  categories: { correctness: "error" },
  env: { ...preset.env, builtin: true },
  rules: {
    ...preset.rules,
    ...antiSlopRules,
    ...policyRules,
    ...pendingRules,
  },
  options: {
    ...presetOptions,
    typeAware: true,
    typeCheck: true,
  },
});
