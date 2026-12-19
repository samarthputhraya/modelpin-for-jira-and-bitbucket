// Generates src/generated/validate-event.js: ajv's standalone (precompiled) validator for the v1 event schema.
// App B validates with this file, so no code is generated at run time in the Forge runtime (DECISIONS, 9 Nov 2026).
// Run after any schema change: npm run build:validator -w packages/contract. tests/validator-drift.test.ts fails
// when the checked-in file no longer matches the schema.
"use strict";

const fs = require("fs");
const path = require("path");
const { buildValidatorSource } = require("./validator-source.cjs");

const out = path.join(__dirname, "..", "src", "generated", "validate-event.js");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, buildValidatorSource());
console.log(`wrote ${path.relative(process.cwd(), out)}`);
