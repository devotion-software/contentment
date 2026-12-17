#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { SiteClient, createServer } from '../src/mcp.js';

if (process.argv.includes('--help')) {
  console.log(`contentment-mcp: lets an AI agent edit a Contentment site over MCP (stdio).

Environment:
  CONTENTMENT_URL              address of the CMS, e.g. https://example.com/cms
  CONTENTMENT_TOKEN            token from Dashboard > Account > API tokens (starts with cmt_)
  CONTENTMENT_MCP_UPLOAD_DIR   optional: folder the agent may upload files from

MCP client config:
  { "mcpServers": { "contentment": { "command": "npx", "args": ["contentment-mcp"],
      "env": { "CONTENTMENT_URL": "https://example.com/cms", "CONTENTMENT_TOKEN": "cmt_..." } } } }`);
  process.exit(0);
}

let handle;
try {
  handle = createServer(new SiteClient({ url: process.env.CONTENTMENT_URL, token: process.env.CONTENTMENT_TOKEN }), {
    uploadDir: process.env.CONTENTMENT_MCP_UPLOAD_DIR,
  });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const pending = new Set();
createInterface({ input: process.stdin })
  .on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    const job = handle(msg, { notify: send })
      .then((r) => r && send(r))
      .catch((e) => send({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32603, message: e.message } }))
      .finally(() => pending.delete(job));
    pending.add(job);
  })
  .on('close', async () => {
    await Promise.all(pending);
    process.exit(0);
  });
