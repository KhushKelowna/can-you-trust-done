import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules/", "site/", ".work/", "runs/", "start/", "src/test/fake-claude.mjs"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  { files: ["**/*.js"], languageOptions: { globals: { process: "readonly", structuredClone: "readonly" } } },
  { files: ["src/page/probe.js"], languageOptions: { globals: { window: "readonly", document: "readonly", getComputedStyle: "readonly", NodeFilter: "readonly", innerHeight: "readonly", innerWidth: "readonly" } } },
  { rules: { "@typescript-eslint/no-explicit-any": "error" } },
);
