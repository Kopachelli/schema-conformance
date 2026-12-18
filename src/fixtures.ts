import type { SurfaceChangeCode, ToolEntry } from './toolsurface.js';

/** A captured real-world `tools/list` before/after pair with its expected surface diff. */
export interface SurfaceFixture {
  name: string;
  description: string;
  /** Where the capture comes from — project, revision, license-relevant notes. */
  provenance: string;
  before: ToolEntry[];
  after: ToolEntry[];
  /** Expected change codes, in any order. Empty array = snapshots identical. */
  expect: SurfaceChangeCode[];
}

const RUN_MENU_ACTION_SCHEMA = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['search', 'get', 'invoke', 'find_key_strings', 'translate_key_string'],
      description: 'What to do',
    },
    nameContains: { type: 'string', description: 'For search: text in the action name (case-insensitive)' },
    areaContains: {
      type: 'string',
      description: 'For search: text in the area, such as "Panel Menus:Layers" (case-insensitive)',
    },
    id: { type: 'integer', minimum: 0, description: 'For get and invoke: the menu action id' },
    text: {
      type: 'string',
      description: 'For find_key_strings: a localised string; for translate_key_string: a $ID/ key string',
    },
    maxResults: {
      type: 'integer',
      minimum: 1,
      maximum: 500,
      description: 'For search: the most actions to return',
      default: 50,
    },
  },
  required: ['action'],
} as const;

const RUN_MENU_ACTION_DESCRIPTION =
  'Look up and invoke InDesign menu actions: search the menu actions by name or area (id, title, area, ' +
  'enabled, checked), read one by id, invoke one by id when it is enabled and opens no dialog, or convert ' +
  'between localised UI strings and language-independent $ID/ key strings (Application.menuActions, ' +
  'findKeyStrings, translateKeyString)';

function runMenuAction(destructive: boolean): ToolEntry {
  return {
    name: 'indesign_run_menu_action',
    title: 'Run Menu Action',
    description: RUN_MENU_ACTION_DESCRIPTION,
    inputSchema: RUN_MENU_ACTION_SCHEMA as unknown as ToolEntry['inputSchema'],
    annotations: {
      readOnlyHint: false,
      destructiveHint: destructive,
      idempotentHint: false,
      openWorldHint: false,
    },
  };
}

/**
 * Captured surface fixtures from real production MCP servers. Each pair is a
 * before/after `tools/list` reconstruction with a known expected diff — use
 * them to test diff tooling against payloads that actually shipped, not
 * synthetic shapes.
 */
export const SURFACE_FIXTURES: SurfaceFixture[] = [
  {
    name: 'adobe-mcp-run-menu-action-destructive-flip',
    description:
      'One intentional annotation flip across a release: destructiveHint false → true, ' +
      'everything else byte-identical. The minimal case a surface differ must report — ' +
      'exactly one annotation-changed entry, no noise.',
    provenance:
      'zachshallbetter/adobe-mcp commit 8a19a4b54715987b17ca26d2692f2365411f6552 (MIT). ' +
      'inputSchema and description verbatim from packages/indesign/src/tools/automation.js; ' +
      'annotation values derived through the server\u2019s compile logic in ' +
      'packages/core/src/annotations.js and packages/indesign/src/types/annotations.js: ' +
      'hints only add to membership sets when truthy, so the pre-commit ' +
      '{ readOnly: false, destructive: false, idempotent: false } produced all-false ' +
      'annotations and the post-commit { destructive: true } flipped exactly one bit. ' +
      'Fixture contributed with the maintainer\u2019s knowledge via ' +
      'modelcontextprotocol/typescript-sdk#3239.',
    before: [runMenuAction(false)],
    after: [runMenuAction(true)],
    expect: ['annotation-changed'],
  },
];
