import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

// Next.js 16 removed `next lint`; this is the same rule set as the former
// .eslintrc.json ("next/core-web-vitals", "next/typescript", "prettier")
// in ESLint 9's flat config format.
export default defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  {
    // Advice for the React Compiler, which this app does not use: it flags
    // react-hook-form's watch() as something the compiler would skip.
    rules: { "react-hooks/incompatible-library": "off" },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "playwright-report/**",
    "test-results/**",
  ]),
]);
