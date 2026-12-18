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
  | 'schema-tightened'
  | 'schema-weakened'
  | 'schema-value-changed'
  | 'schema-appeared'
  | 'schema-vanished';

/**
 * What a change means for the clients calling this tool:
 * - `breaking` — existing client behavior can fail: calls that were valid are
 *   rejected, or results arrive outside the shape clients coded against.
 * - `review` — no client breakage, but the contract visibly shifted; a human
 *   should confirm it was intentional.
 * - `info` — safe or additive; visible in the diff, fine to ship.
 */
export type SurfaceSeverity = 'breaking' | 'review' | 'info';

export interface SurfaceChange {
  code: SurfaceChangeCode;
  severity: SurfaceSeverity;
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

/**
 * Severity of a schema shift depends on the schema's role — the breaking
 * direction is opposite for input and output:
 *
 * - `inputSchema` validates what clients SEND. Tightening rejects calls that
 *   used to be valid: breaking. Loosening degrades validation but breaks no
 *   caller: review.
 * - `outputSchema` promises what clients RECEIVE. Loosening means values
 *   arrive outside the shape clients coded against: breaking. Tightening
 *   only ever narrows toward what they already handle: info.
 *
 * Value changes (`enum` altered, `minimum` moved) cannot be strictness-ordered
 * mechanically — a narrowed enum and a widened one look alike — so they are
 * conservatively breaking for both roles.
 */
function schemaSeverity(
  role: 'inputSchema' | 'outputSchema',
  kind: 'tightened' | 'weakened' | 'value-changed' | 'appeared' | 'vanished',
): SurfaceSeverity {
  if (role === 'inputSchema') {
    if (kind === 'tightened' || kind === 'value-changed' || kind === 'appeared') return 'breaking';
    return 'review'; // weakened, vanished — validation degraded, no caller breaks
  }
  if (kind === 'weakened' || kind === 'value-changed' || kind === 'vanished') return 'breaking';
  return 'info'; // tightened, appeared — the promise only got stronger
}

function compareSchema(
  tool: string,
  role: 'inputSchema' | 'outputSchema',
  before: Schema | undefined,
  after: Schema | undefined,
  out: SurfaceChange[],
): void {
  if (before === undefined && after === undefined) return;
  const basePath = `$.${role}`;

  if (before === undefined || after === undefined) {
    const kind = before === undefined ? 'appeared' : 'vanished';
    out.push({
      code: kind === 'appeared' ? 'schema-appeared' : 'schema-vanished',
      severity: schemaSeverity(role, kind),
      tool,
      path: basePath,
      message:
        kind === 'appeared'
          ? `${role} appeared on "${tool}" — previously unconstrained.`
          : `${role} vanished from "${tool}" — no contract remains.`,
    });
    return;
  }
  if (structurallyEqual(before, after)) return;

  // Bidirectional loss analysis. forward = what `after` lost (weakening);
  // reverse = what `after` carries that `before` did not (tightening).
  // constraint-changed/property-dropped/structure-changed appear in both
  // directions for value changes, so a hit on both sides means the value
  // moved and strictness cannot be ordered mechanically.
  const forward = new Map(checkConversion(before, after).map((d) => [d.path, d]));
  const reverse = new Map(checkConversion(after, before).map((d) => [d.path, d]));
  const paths = [...new Set([...forward.keys(), ...reverse.keys()])].sort();

  for (const p of paths) {
    const inForward = forward.has(p);
    const inReverse = reverse.has(p);
    const kind =
      inForward && inReverse ? 'value-changed' : inForward ? 'weakened' : 'tightened';
    const diag = forward.get(p) ?? reverse.get(p);
    out.push({
      code:
        kind === 'value-changed'
          ? 'schema-value-changed'
          : kind === 'weakened'
            ? 'schema-weakened'
            : 'schema-tightened',
      severity: schemaSeverity(role, kind),
      tool,
      path: basePath + p.slice(1),
      message: `${role} of "${tool}": ${diag?.message ?? 'constraint changed'}`,
    });
  }
}

/**
 * Diff two `tools/list`-style snapshots — the contract a server presents to
 * clients — and report every visible change with a client-impact severity.
 * Built for PR checks: capture the list before and after a change, then fail
 * the build on `breaking` entries and review the rest.
 *
 * Semantics, deliberately asymmetric:
 *
 * - **Annotations and metadata** are reported symmetrically with before/after
 *   values, because any change is review-worthy even when intentional (a
 *   `destructiveHint` flip is usually deliberate — the point is that reviewers
 *   see it).
 * - **Schemas** are analyzed in both directions and classified by role:
 *   tightening an `inputSchema` is breaking, loosening it is review;
 *   loosening an `outputSchema` is breaking, tightening it is info. Value
 *   changes that cannot be strictness-ordered are conservatively breaking.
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
        severity: 'breaking',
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
        severity: 'info',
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
        severity: 'review',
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
        severity: 'info',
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
