import { checkConversion } from './check.js';
import { structurallyEqual } from './stable.js';
import type { Schema } from './types.js';

/** The MCP `tools/list` entry shape this differ understands. Extra keys are tolerated and ignored. */
export interface ToolEntry {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Schema;
  outputSchema?: Schema;
  annotations?: Record<string, unknown>;
}

export type SurfaceChangeCode =
  | 'tool-added'
  | 'tool-removed'
  | 'annotation-changed'
  | 'metadata-changed'
  | 'schema-regression'
  | 'schema-changed';

export interface SurfaceChange {
  code: SurfaceChangeCode;
  /** Tool name the change belongs to. */
  tool: string;
  /** JSON path within the tool entry, e.g. `$.annotations.destructiveHint`. */
  path: string;
  before?: unknown;
  after?: unknown;
  message: string;
}

function fmt(v: unknown): string {
  return v === undefined ? '(absent)' : JSON.stringify(v);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function compareSchema(
  tool: string,
  key: 'inputSchema' | 'outputSchema',
  before: Schema | undefined,
  after: Schema | undefined,
  out: SurfaceChange[],
): void {
  if (before === undefined && after === undefined) return;
  const path = `$.${key}`;
  if (before === undefined || after === undefined) {
    out.push({
      code: 'schema-changed',
      tool,
      path,
      message: `${key} ${before === undefined ? 'appeared' : 'disappeared'} on "${tool}".`,
    });
    return;
  }
  if (structurallyEqual(before, after)) return;

  const diagnostics = checkConversion(before, after);
  if (diagnostics.length === 0) {
    out.push({
      code: 'schema-changed',
      tool,
      path,
      message:
        `${key} of "${tool}" changed without detected constraint loss — ` +
        'typically added or tightened constraints. Not breaking for existing callers, but review the diff.',
    });
    return;
  }
  for (const d of diagnostics) {
    out.push({
      code: 'schema-regression',
      tool,
      path: path + d.path.slice(1),
      message: `${key} of "${tool}": ${d.message}`,
    });
  }
}

/**
 * Diff two `tools/list`-style snapshots — the contract a server presents to
 * clients — and report every visible change. Built for PR checks: capture the
 * list before and after a change and fail or annotate the build on what
 * shifted.
 *
 * Semantics, deliberately asymmetric:
 *
 * - **Annotations and metadata** are reported symmetrically with before/after
 *   values, because any change is review-worthy even when intentional (a
 *   `destructiveHint` flip is usually deliberate — the point is that reviewers
 *   see it).
 * - **Schemas** are checked directionally with `checkConversion(before, after)`:
 *   dropped or weakened constraints surface as `schema-regression` entries with
 *   full paths. A difference with no directional loss surfaces as one
 *   informational `schema-changed` entry — typically tightened constraints,
 *   which do not break existing callers.
 *
 * Tools are matched by `name`. Order does not matter.
 */
export function diffToolList(before: ToolEntry[], after: ToolEntry[]): SurfaceChange[] {
  const out: SurfaceChange[] = [];
  const beforeByName = new Map(before.map((t) => [t.name, t]));
  const afterByName = new Map(after.map((t) => [t.name, t]));

  for (const t of before) {
    if (!afterByName.has(t.name)) {
      out.push({
        code: 'tool-removed',
        tool: t.name,
        path: '$',
        message: `Tool "${t.name}" was removed — breaking for every client that calls it.`,
      });
    }
  }
  for (const t of after) {
    if (!beforeByName.has(t.name)) {
      out.push({
        code: 'tool-added',
        tool: t.name,
        path: '$',
        message: `Tool "${t.name}" was added.`,
      });
    }
  }

  for (const [name, b] of beforeByName) {
    const a = afterByName.get(name);
    if (!a) continue;

    const annA = isObject(a.annotations) ? a.annotations : {};
    const annB = isObject(b.annotations) ? b.annotations : {};
    for (const key of [...new Set([...Object.keys(annB), ...Object.keys(annA)])].sort()) {
      const bv = annB[key];
      const av = annA[key];
      if (structurallyEqual(bv, av)) continue;
      out.push({
        code: 'annotation-changed',
        tool: name,
        path: `$.annotations.${key}`,
        before: bv,
        after: av,
        message: `Annotation "${key}" on "${name}" changed: ${fmt(bv)} → ${fmt(av)}.`,
      });
    }

    for (const key of ['title', 'description'] as const) {
      if (b[key] === a[key]) continue;
      out.push({
        code: 'metadata-changed',
        tool: name,
        path: `$.${key}`,
        before: b[key],
        after: a[key],
        message: `${key} of "${name}" changed.`,
      });
    }

    compareSchema(name, 'inputSchema', b.inputSchema, a.inputSchema, out);
    compareSchema(name, 'outputSchema', b.outputSchema, a.outputSchema, out);
  }

  return out;
}
