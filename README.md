# schema-conformance

[![npm](https://img.shields.io/npm/v/schema-conformance)](https://www.npmjs.com/package/schema-conformance) [![minzip](https://img.shields.io/bundlephobia/minzip/schema-conformance)](https://bundlephobia.com/package/schema-conformance) [![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](https://www.npmjs.com/package/schema-conformance?activeTab=dependencies)

Shared conformance corpus and diagnostic engine for **AI tool-schema conversions**.

> *"Does this tool definition still mean the same thing after passing through a schema library, SDK, gateway, and model provider?"*

Provider and gateway pipelines silently drop JSON Schema constraints — array bounds, numeric ranges, string patterns — between the application's contract and the request actually sent. This package gives SDK maintainers a shared corpus and a checker to catch that drift in CI.

## Usage

```ts
import { checkConversion, diffToolList, findCounterexample, profileConverter, runCorpus } from 'schema-conformance';

// Audit one conversion.
const diagnostics = checkConversion(originalSchema, convertedSchema);
// → [{ code: 'constraint-dropped', path: '$.properties.tags.maxItems', ... }]

// Prove acceptance drift with a concrete value.
const ce = findCounterexample(originalSchema, convertedSchema);

// Self-check the corpus + checker (smoke test for this package).
runCorpus();

// Profile your own converter against the corpus in CI.
const results = profileConverter((schema) => myConverter(schema));
// results[i].passed === false means a supported constraint was lost.

// Diff two MCP `tools/list` snapshots — the PR contract check.
const changes = diffToolList(beforeSnapshot.tools, afterSnapshot.tools);
// → [{ code: 'annotation-changed', tool: 'run_menu_action',
//      path: '$.annotations.destructiveHint', before: false, after: true, ... }]
```

## What it checks

`checkConversion(original, converted)` walks the original schema and reports, with JSON paths:

- `constraint-dropped` — a constraint keyword vanished (`maxItems`, `pattern`, `minimum`, `enum`, `additionalProperties: false`, …)
- `constraint-changed` — a constraint's value differs (`enum` narrowed, `type` widened, `required` altered)
- `property-dropped` — a `properties` entry disappeared
- `structure-changed` — a schema node became a non-object

Supported keywords: `type`, `enum`, `const`, `required`, `properties`, `additionalProperties`, `items` (schema and tuple forms), `minItems`/`maxItems`, `uniqueItems`, `minLength`/`maxLength`, `pattern`, `minimum`/`maximum`, `exclusiveMinimum`/`exclusiveMaximum` (both draft forms), `multipleOf`, `minProperties`/`maxProperties`. Annotation keywords (`title`, `description`, `format`, `$schema`, …) are ignored.

`validate(value, schema)` implements the matching validation subset, and `findCounterexample` uses bounded probe generation (`sample`) to produce a concrete value the original accepted but the conversion rejects — evidence, not just a diff.

## Diffing `tools/list` snapshots

`diffToolList(before, after)` compares two MCP `tools/list` results — the contract a server presents to clients — and reports every visible change with a **client-impact severity**. Built for PR checks: capture the list at the merge base and the PR head, fail the build on breaking entries. Ready-made pieces: [examples/capture-tool-list.mjs](examples/capture-tool-list.mjs) snapshots any stdio server (zero-dep raw JSON-RPC, pagination-aware), [examples/tool-contract-pr-check.mjs](examples/tool-contract-pr-check.mjs) prints and exit-codes the diff, and [examples/tool-contracts.yml](examples/tool-contracts.yml) is a drop-in GitHub Actions workflow wiring both.

Reported change codes and severities:

- `tool-added` (info) / `tool-removed` (**breaking** — every caller of it fails)
- `annotation-changed` (review) — any annotation value change, with before/after (e.g. `destructiveHint: false → true`), including keys appearing or disappearing. Review-worthy even when intentional: the point is that reviewers see it.
- `metadata-changed` (info) — `title` / `description` edits
- `schema-tightened` / `schema-weakened` / `schema-value-changed` — constraint-level diffs inside `inputSchema`/`outputSchema`, classified bidirectionally
- `schema-appeared` / `schema-vanished` — a whole schema was added or removed

Severity is **role-aware, because the breaking direction is opposite for input and output schemas**:

| change | in `inputSchema` | in `outputSchema` |
|---|---|---|
| tightened (constraints added) | **breaking** — rejects previously valid calls | info — the promise got stronger |
| weakened (constraints dropped) | review — validation degraded, no caller breaks | **breaking** — clients receive out-of-contract values |
| value changed (`enum`, `minimum`, …) | **breaking** | **breaking** |

Value changes are conservative: a narrowed enum and a widened one cannot be strictness-ordered mechanically, so both are breaking until a human looks. `inputSchema` appearing is breaking (previously unconstrained input is now rejected); vanishing is review. `outputSchema` appearing is info; vanishing is breaking.

`SURFACE_FIXTURES` ships captured before/after pairs from real production servers — currently the `indesign_run_menu_action` annotation flip from [adobe-mcp](https://github.com/zachshallbetter/adobe-mcp) commit `8a19a4b`, with schema verbatim and annotation values derived through the server's own compile logic. Use the fixtures to test your own diff tooling against payloads that actually shipped.

## Guarantees and limits

- Directional: it detects losses **relative to the original**. Constraints a converter adds are not reported (they surface via `findCounterexample` instead). `diffToolList` runs the comparison in both directions, so additions surface there as `schema-tightened`.
- It covers the keyword subset above — not full JSON Schema. Unknown keywords (including newer spec additions like `execution`) are ignored on both sides.
- Keyword interactions are out of scope: dropping a property under `additionalProperties: false` is reported as a plain drop, not as the effective tightening it really is. When in doubt the classification is conservative, and the before/after values are always in the output for human review.
- `findCounterexample` is bounded sampling: `null` means "no counterexample found", not "schemas are equivalent".
- Intended as a **development dependency**: run it in converter/SDK test suites, not on production request paths.

## Development

```sh
npm install
npm test
```

Zero runtime dependencies. Works in Node and browsers (pure TypeScript).

## Related packages

- [bounded-json](https://github.com/Kopachelli/bounded-json) — adversarial JSON parsing
- [workspace-edit](https://github.com/Kopachelli/workspace-edit) — atomic file edits

All by the same author; zero dependencies, MIT.
