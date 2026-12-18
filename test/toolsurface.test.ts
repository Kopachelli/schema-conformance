import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffToolList, SURFACE_FIXTURES } from '../dist/esm/index.js';
import type { ToolEntry } from '../dist/esm/index.js';

const baseTool: ToolEntry = {
  name: 'example',
  title: 'Example',
  description: 'Does a thing',
  inputSchema: {
    type: 'object',
    properties: { n: { type: 'integer', minimum: 1, maximum: 10 } },
    required: ['n'],
  },
  outputSchema: {
    type: 'object',
    properties: { status: { type: 'string', enum: ['ok', 'error'] } },
    required: ['status'],
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

function withInput(props: Record<string, unknown>, extra: Record<string, unknown> = {}): ToolEntry {
  return {
    ...baseTool,
    inputSchema: { type: 'object', properties: props, required: ['n'], ...extra } as ToolEntry['inputSchema'],
  };
}

test('identical snapshots produce no changes', () => {
  assert.deepEqual(diffToolList([baseTool], [baseTool]), []);
  assert.deepEqual(diffToolList([baseTool], [JSON.parse(JSON.stringify(baseTool))]), []);
});

test('added and removed tools are reported with severities', () => {
  const removed = diffToolList([baseTool], []);
  assert.equal(removed.length, 1);
  assert.equal(removed[0].code, 'tool-removed');
  assert.equal(removed[0].severity, 'breaking');
  const added = diffToolList([], [baseTool]);
  assert.equal(added[0].code, 'tool-added');
  assert.equal(added[0].severity, 'info');
});

test('annotation flip reports before/after values at review severity', () => {
  const after: ToolEntry = {
    ...baseTool,
    annotations: { ...baseTool.annotations, destructiveHint: true },
  };
  const changes = diffToolList([baseTool], [after]);
  assert.equal(changes.length, 1);
  const c = changes[0];
  assert.equal(c.code, 'annotation-changed');
  assert.equal(c.severity, 'review');
  assert.equal(c.path, '$.annotations.destructiveHint');
  assert.equal(c.before, false);
  assert.equal(c.after, true);
});

test('annotation disappearing is reported with (absent)', () => {
  const after: ToolEntry = {
    ...baseTool,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  };
  const c = diffToolList([baseTool], [after]).find((x) => x.path === '$.annotations.openWorldHint');
  assert.ok(c);
  assert.equal(c.before, false);
  assert.equal(c.after, undefined);
  assert.match(c.message, /\(absent\)/);
});

// --- the role-aware matrix: inputSchema ---

test('inputSchema tightening (added constraint) is schema-tightened + breaking', () => {
  // after gains minLength where before had none — rejects previously valid calls.
  const before = withInput({ name: { type: 'string' }, n: { type: 'integer', minimum: 1, maximum: 10 } });
  const after = withInput({ name: { type: 'string', minLength: 1 }, n: { type: 'integer', minimum: 1, maximum: 10 } });
  const changes = diffToolList([before], [after]);
  const c = changes.find((x) => x.path.includes('minLength'));
  assert.ok(c, 'expected a minLength entry');
  assert.equal(c.code, 'schema-tightened');
  assert.equal(c.severity, 'breaking');
});

test('inputSchema loosening (dropped constraint) is schema-weakened + review', () => {
  const after = withInput({ n: { type: 'integer', minimum: 1 } });
  const changes = diffToolList([baseTool], [after]);
  const c = changes.find((x) => x.path === '$.inputSchema.properties.n.maximum');
  assert.ok(c);
  assert.equal(c.code, 'schema-weakened');
  assert.equal(c.severity, 'review');
});

test('inputSchema value change is schema-value-changed + breaking', () => {
  const after = withInput({ n: { type: 'integer', minimum: 3, maximum: 10 } });
  const changes = diffToolList([baseTool], [after]);
  const c = changes.find((x) => x.path === '$.inputSchema.properties.n.minimum');
  assert.ok(c);
  assert.equal(c.code, 'schema-value-changed');
  assert.equal(c.severity, 'breaking');
});

test('inputSchema appearing is breaking; vanishing is review', () => {
  const noInput: ToolEntry = { ...baseTool };
  delete noInput.inputSchema;
  const appeared = diffToolList([noInput], [baseTool]);
  assert.equal(appeared[0].code, 'schema-appeared');
  assert.equal(appeared[0].severity, 'breaking');
  const vanished = diffToolList([baseTool], [noInput]);
  const v = vanished.find((x) => x.path === '$.inputSchema');
  assert.ok(v);
  assert.equal(v.code, 'schema-vanished');
  assert.equal(v.severity, 'review');
});

// --- the role-aware matrix: outputSchema ---

test('outputSchema loosening is schema-weakened + breaking (clients receive out-of-contract values)', () => {
  const after: ToolEntry = {
    ...baseTool,
    outputSchema: { type: 'object', properties: { status: { type: 'string' } }, required: ['status'] },
  };
  const changes = diffToolList([baseTool], [after]);
  const c = changes.find((x) => x.path === '$.outputSchema.properties.status.enum');
  assert.ok(c, 'expected an enum entry');
  assert.equal(c.code, 'schema-weakened');
  assert.equal(c.severity, 'breaking');
});

test('outputSchema tightening is schema-tightened + info (the promise only got stronger)', () => {
  const before: ToolEntry = {
    ...baseTool,
    outputSchema: { type: 'object', properties: { status: { type: 'string' } }, required: ['status'] },
  };
  const changes = diffToolList([before], [baseTool]);
  const c = changes.find((x) => x.path === '$.outputSchema.properties.status.enum');
  assert.ok(c);
  assert.equal(c.code, 'schema-tightened');
  assert.equal(c.severity, 'info');
});

test('outputSchema vanishing is breaking; appearing is info', () => {
  const noOutput: ToolEntry = { ...baseTool };
  delete noOutput.outputSchema;
  const vanished = diffToolList([baseTool], [noOutput]);
  const v = vanished.find((x) => x.path === '$.outputSchema');
  assert.ok(v);
  assert.equal(v.severity, 'breaking');
  const appeared = diffToolList([noOutput], [baseTool]);
  const ap = appeared.find((x) => x.path === '$.outputSchema');
  assert.ok(ap);
  assert.equal(ap.severity, 'info');
});

// --- metadata, ordering, fixtures ---

test('title and description changes are info-level metadata entries', () => {
  const after: ToolEntry = { ...baseTool, title: 'New Title' };
  const changes = diffToolList([baseTool], [after]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].code, 'metadata-changed');
  assert.equal(changes[0].severity, 'info');
  assert.equal(changes[0].path, '$.title');
});

test('snapshot order does not matter', () => {
  const other: ToolEntry = { ...baseTool, name: 'second' };
  assert.deepEqual(diffToolList([baseTool, other], [other, baseTool]), []);
});

test('mixed diffs classify each path independently', () => {
  // minimum moves (value change) while maximum is dropped (weakening).
  const after = withInput({ n: { type: 'integer', minimum: 3 } });
  const changes = diffToolList([baseTool], [after]);
  const min = changes.find((x) => x.path.endsWith('minimum'));
  const max = changes.find((x) => x.path.endsWith('maximum'));
  assert.ok(min && max);
  assert.equal(min.code, 'schema-value-changed');
  assert.equal(max.code, 'schema-weakened');
});

test('surface fixtures: every pair produces its expected change codes', () => {
  for (const f of SURFACE_FIXTURES) {
    const changes = diffToolList(f.before, f.after);
    const got = [...new Set(changes.map((c) => c.code))].sort();
    const want = [...new Set(f.expect)].sort();
    assert.deepEqual(got, want, `fixture ${f.name}: got ${JSON.stringify(changes, null, 2)}`);
  }
});

test('adobe-mcp fixture reports exactly one bit: destructiveHint false → true', () => {
  const f = SURFACE_FIXTURES.find((x) => x.name === 'adobe-mcp-run-menu-action-destructive-flip');
  assert.ok(f, 'fixture present');
  const changes = diffToolList(f.before, f.after);
  assert.equal(changes.length, 1);
  const c = changes[0];
  assert.equal(c.code, 'annotation-changed');
  assert.equal(c.tool, 'indesign_run_menu_action');
  assert.equal(c.path, '$.annotations.destructiveHint');
  assert.equal(c.before, false);
  assert.equal(c.after, true);
});
