#!/usr/bin/env node
// Send a reply to muse via 1888 API.
// Usage: node orchestrator/tools/muse-reply.mjs <message>
//        node orchestrator/tools/muse-reply.mjs --file <path>
// The message MUST be plain text — 1888's shell scanner rejects messages
// containing shell-like patterns (curl, node, timeout, @file, JSON, etc.).
import { readFileSync } from 'node:fs';

let msg = process.argv[2] || '';
if (msg === '--file') {
  msg = readFileSync(process.argv[3], 'utf8').trim();
}
if (!msg) {
  console.error('Usage: node muse-reply.mjs <message>');
  process.exit(2);
}
const body = JSON.stringify({ seat: 'muse', message: msg });
try {
  const r = await fetch('http://127.0.0.1:1888/api/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json();
  console.log(JSON.stringify(j, null, 2));
  if (!j.ok) process.exit(1);
} catch (e) {
  console.error('ERROR:', e.message);
  process.exit(1);
}