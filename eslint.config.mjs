import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const deepImportPattern = {
  group: ["@/modules/*/*", "@/modules/*/**"],
  message:
    "Import a module only via its public entry point: '@/modules/<name>' (index.ts), never deep paths.",
};

const productionBan = {
  name: "@/modules/production",
  message:
    "inventory and traceability must not depend on the production module (dependency direction).",
};

const banOf = (...names) => names.map((n) => ({
  name: `@/modules/${n}`,
  message: `This module must not depend on ${n} (dependency direction).`,
}));

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
      "next-env.d.ts",
      "src/components/ui/**",
    ],
  },
  // Unused parameters are allowed when prefixed with an underscore (e.g. a reserved `_ctx`).
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
    },
  },
  // Module boundary: no deep imports into modules from outside them.
  {
    files: ["**/*.{ts,tsx,mjs,js}"],
    ignores: [
      "src/seed/**",
      "tests/**",
      "src/shared/db/schema.ts",
    ],
    rules: {
      "no-restricted-imports": ["error", { patterns: [deepImportPattern] }],
    },
  },
  // inventory imports no other module (also keeps the deep-import ban).
  {
    files: ["src/modules/inventory/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [productionBan, ...banOf("purchasing", "catalog", "traceability")],
          patterns: [deepImportPattern],
        },
      ],
    },
  },
  // traceability imports no other module.
  {
    files: ["src/modules/traceability/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [productionBan, ...banOf("purchasing", "catalog", "inventory")],
          patterns: [deepImportPattern],
        },
      ],
    },
  },
  // purchasing may import only inventory.
  {
    files: ["src/modules/purchasing/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [productionBan, ...banOf("traceability", "catalog")],
          patterns: [deepImportPattern],
        },
      ],
    },
  },
  // production may import catalog, inventory, traceability and workforce (not purchasing).
  {
    files: ["src/modules/production/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...banOf("purchasing")],
          patterns: [deepImportPattern],
        },
      ],
    },
  },
  // identity imports no other module, and no module imports identity (only src/app does).
  {
    files: ["src/modules/identity/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [productionBan, ...banOf("purchasing", "catalog", "inventory", "traceability")],
          patterns: [deepImportPattern],
        },
      ],
    },
  },
  // workforce may import only catalog.
  {
    files: ["src/modules/workforce/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [productionBan, ...banOf("traceability", "purchasing", "inventory")],
          patterns: [deepImportPattern],
        },
      ],
    },
  },
  // customers imports no other module (ADR-36); production may import it.
  {
    files: ["src/modules/customers/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [productionBan, ...banOf("traceability", "purchasing", "inventory", "catalog", "workforce", "identity")],
          patterns: [deepImportPattern],
        },
      ],
    },
  },
  // catalog may import only inventory.
  {
    files: ["src/modules/catalog/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [productionBan, ...banOf("traceability", "purchasing")],
          patterns: [deepImportPattern],
        },
      ],
    },
  },
];

export default eslintConfig;
