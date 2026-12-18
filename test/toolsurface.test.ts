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
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

test('identical snapshots produce no changes', () => {
  assert.deepEqual(diffToolList([baseTool], [baseTool]), []);
  assert.deepEqual(diffToolList([baseTool], [JSON.parse(JSON.stringify(baseTool))]), []);
});

test('added and removed tools are reported', () => {
  const changes = diffToolList([baseTool], []);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].code, 'tool-removed');
  assert.equal(changes[0].tool, 'example');
  const added = diffToolList([], [baseTool]);
  assert.equal(added.length, 1);
  assert.equal(added[0].code, 'tool-added');
});

test('annotation flip reports before/after values', () => {
  const after: ToolEntry = {
    ...baseTool,
    annotations: { ...baseTool.annotations, destructiveHint: true },
  };
  const changes = diffToolList([baseTool], [after]);
  assert.equal(changes.length, 1);
  const c = changes[0];
  assert.equal(c.code, 'annotation-changed');
  assert.equal(c.path, '$.annotations.destructiveHint');
  assert.equal(c.before, false);
  assert.equal(c.after, true);
});

test('annotation appearing or disappearing is reported with (absent)', () => {
  const after: ToolEntry = {
    ...baseTool,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  };
  const changes = diffToolList([baseTool], [after]);
  const c = changes.find((x) => x.path === '$.annotations.openWorldHint');
  assert.ok(c, 'expected an openWorldHint change');
  assert.equal(c.before, false);
  assert.equal(c.after, undefined);
  assert.match(c.message, /\(absent\)/);
});

test('dropped schema constraint is a regression with full path', () => {
  const after: ToolEntry = {
    ...baseTool,
    inputSchema: {
      type: 'object',
      properties: { n: { type: 'integer', minimum: 1 } },
      required: ['n'],
    },
  };
  const changes = diffToolList([baseTool], [after]);
  assert.equal(changes.length, 1);
  const c = changes[0];
  assert.equal(c.code, 'schema-regression');
  assert.equal(c.path, '$.inputSchema.properties.n.maximum');
});

test('changed constraint values are regressions; additive constraints are informational', () => {
  // minimum 1→3 narrows the accepted range: a value the original accepted
  // can now be rejected — constraint-changed directionally, so regression class.
  const narrowed: ToolEntry = {
    ...baseTool,
    inputSchema: {
      type: 'object',
      properties: { n: { type: 'integer', minimum: 3, maximum: 10 } },
      required: ['n'],
    },
  };
  const narrowedChanges = diffToolList([baseTool], [narrowed]);
  assert.equal(narrowedChanges.length, 1);
  assert.equal(narrowedChanges[0].code, 'schema-regression');
  assert.equal(narrowedChanges[0].path, '$.inputSchema.properties.n.minimum');

  // A purely additive property weakens nothing callers rely on: informational.
  const additive: ToolEntry = {
    ...baseTool,
    inputSchema: {
      type: 'object',
      properties: { n: { type: 'integer', minimum: 1, maximum: 10 }, extra: { type: 'string' } },
      required: ['n'],
    },
  };
  const additiveChanges = diffToolList([baseTool], [additive]);
  assert.equal(additiveChanges.length, 1);
  assert.equal(additiveChanges[0].code, 'schema-changed');
  assert.match(additiveChanges[0].message, /without detected constraint loss/);
});

test('title and description changes are metadata entries', () => {
  const after: ToolEntry = { ...baseTool, title: 'New Title' };
  const changes = diffToolList([baseTool], [after]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].code, 'metadata-changed');
  assert.equal(changes[0].path, '$.title');
});

test('snapshot order does not matter', () => {
  const other: ToolEntry = { ...baseTool, name: 'second' };
  const a = diffToolList([baseTool, other], [other, baseTool]);
  assert.deepEqual(a, []);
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
