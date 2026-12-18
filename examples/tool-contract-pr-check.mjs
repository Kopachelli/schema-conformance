/**
 * PR contract check for MCP servers: diff the server's `tools/list` output
 * between the merge base and the PR head, print what changed, fail on
 * regressions.
 *
 * Wire it in CI by capturing the list twice — once with the base ref's build,
 * once with the PR's — however your server exposes it (stdio, HTTP). This
 * example uses two inline snapshots for clarity.
 */
import { diffToolList } from 'schema-conformance';

// const before = await listTools(baseBuild);
// const after = await listTools(prBuild);
import { readFileSync } from 'node:fs';

const [beforeFile, afterFile] = process.argv.slice(2);
if (!beforeFile || !afterFile) {
  console.log('usage: node tool-contract-pr-check.mjs before.json after.json');
  console.log('each file: a tools/list result — { "tools": [...] } or a bare array');
  process.exit(2);
}

function loadTools(file) {
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  return Array.isArray(parsed) ? parsed : parsed.tools;
}

const changes = diffToolList(loadTools(beforeFile), loadTools(afterFile));

if (changes.length === 0) {
  console.log('tool contract unchanged');
  process.exit(0);
}

for (const c of changes) {
  const vals =
    c.before !== undefined || c.after !== undefined
      ? ` (${JSON.stringify(c.before)} → ${JSON.stringify(c.after)})`
      : '';
  console.log(`${c.code.padEnd(20)} ${c.tool} ${c.path}${vals}`);
}

// Breaking classes fail the build; informational ones (tool-added,
// metadata-changed, schema-changed) are printed but do not.
const breaking = changes.filter((c) => c.code === 'tool-removed' || c.code === 'schema-regression');
if (breaking.length > 0) {
  console.error(`\n${breaking.length} breaking change(s) — see above`);
  process.exit(1);
}
console.log(`\n${changes.length} change(s), none breaking`);
