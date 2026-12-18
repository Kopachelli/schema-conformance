/**
 * Capture the `tools/list` output of any stdio MCP server into a JSON file —
 * the snapshot format diffToolList consumes. Zero dependencies; speaks raw
 * newline-delimited JSON-RPC, no SDK required.
 *
 * Usage:
 *   node examples/capture-tool-list.mjs -- node dist/server.js > tools.json
 *   node examples/capture-tool-list.mjs -- npx -y some-mcp-server --flag > tools.json
 *
 * Everything after `--` is the server command. Output is the full
 * tools/list result object: { "tools": [...] }. Paginated results are
 * followed to the end. The server's own stdout is the protocol channel, so
 * servers that print noise on stdout may need a quiet flag.
 *
 * In CI, capture twice — merge-base build and PR build — then diff:
 *   node examples/tool-contract-pr-check.mjs base.json pr.json
 */
import { spawn } from 'node:child_process';

const PROTOCOL_VERSION = '2025-06-18';
const TIMEOUT_MS = 30_000;

const sep = process.argv.indexOf('--');
const cmd = process.argv.slice(sep + 1);
if (sep === -1 || cmd.length === 0) {
  console.error('usage: node capture-tool-list.mjs -- <server command> [args...]');
  process.exit(2);
}

const child = spawn(cmd[0], cmd.slice(1), { stdio: ['pipe', 'pipe', 'inherit'] });

let buffer = '';
const pending = new Map();
let nextId = 1;

function send(method, params, id) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...(id ? { id } : {}), method, ...(params ? { params } : {}) }) + '\n');
}
function request(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    send(method, params, id);
  });
}

child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue; // server noise on stdout — not protocol
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(`${msg.error.code}: ${msg.error.message}`)) : resolve(msg.result);
    }
  }
});

function fail(message, code = 1) {
  console.error(`capture-tool-list: ${message}`);
  child.kill('SIGKILL');
  process.exit(code);
}

const timer = setTimeout(() => fail(`no response within ${TIMEOUT_MS / 1000}s — is this an MCP stdio server?`), TIMEOUT_MS);
child.on('error', (err) => fail(`spawn failed: ${err.message}`, 2));
child.on('exit', (code) => {
  if (pending.size > 0) fail(`server exited (code ${code}) mid-handshake`);
});

try {
  const init = await request('initialize', {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'schema-conformance-capture', version: '0.3.0' },
  });
  if (!init?.serverInfo) fail('initialize returned no serverInfo');
  send('notifications/initialized');

  const tools = [];
  let cursor;
  do {
    const page = await request('tools/list', cursor ? { cursor } : {});
    tools.push(...(page.tools ?? []));
    cursor = page.nextCursor;
  } while (cursor);

  process.stdout.write(JSON.stringify({ tools }, null, 2) + '\n');
  clearTimeout(timer);
  child.kill('SIGTERM');
  setTimeout(() => child.kill('SIGKILL'), 1000).unref();
  process.exit(0);
} catch (err) {
  fail(err.message);
}
