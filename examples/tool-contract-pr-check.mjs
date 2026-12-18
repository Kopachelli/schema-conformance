/**
 * PR contract check for MCP servers: diff the server's `tools/list` output
 * between the merge base and the PR head, print what changed with its
 * client-impact severity, fail on breaking changes.
 *
 * Wire it in CI by capturing the list twice — once with the base ref's build,
 * once with the PR's — using capture-tool-list.mjs. A ready-made workflow
 * template lives in examples/tool-contracts.yml.
 *
 * Usage: node tool-contract-pr-check.mjs before.json after.json
 */
import { diffToolList } from 'schema-conformance';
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

const RANK = { breaking: 0, review: 1, info: 2 };
changes.sort((a, b) => RANK[a.severity] - RANK[b.severity]);

const show = (v) => (v === undefined ? '(absent)' : JSON.stringify(v));
for (const c of changes) {
  const vals =
    c.before !== undefined || c.after !== undefined
      ? ` (${show(c.before)} → ${show(c.after)})`
      : '';
  console.log(`${c.severity.padEnd(9)} ${c.code.padEnd(20)} ${c.tool} ${c.path}${vals}`);
}

// Severity decides the exit code: breaking fails the build, review/info are printed for humans.
const breaking = changes.filter((c) => c.severity === 'breaking');
const review = changes.filter((c) => c.severity === 'review');
console.log('');
if (breaking.length > 0) {
  console.error(`${breaking.length} breaking, ${review.length} to review, ${changes.length} total — failing`);
  process.exit(1);
}
console.log(`${changes.length} change(s), none breaking`);
