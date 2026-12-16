#!/usr/bin/env node
/**
 * dsh-deliver.mjs - deliver a message into a running DeepSeek Harness (dsh) web-lean seat.
 *
 * Verified 2026-12-14 against dsh web-lean on 127.0.0.1:3081 (T-632):
 *   auth: GET /?token=<process launch token> mints a signed browser cookie.
 *   rpc:  POST /api/<namespace>/<method>
 *         { type: 'client-request', rpcId, method, payload: { args } }
 *   used: session/list, session/create { request }, session/prompt { request }.
 *
 * The launch token is printed once to the dsh process stdout. Historical tokens
 * accumulate in the supervisor log, so the most recent distinct tokens are tried
 * in order until the index request authenticates. Tokens and cookies are never
 * printed, logged, or written to disk.
 *
 * Usage:
 *   node orchestrator/tools/dsh-deliver.mjs list [--json]
 *   node orchestrator/tools/dsh-deliver.mjs read --session <id> [--turns 3] [--json]
 *   node orchestrator/tools/dsh-deliver.mjs send --session <id> --text "..." [--mode queue|steer]
 *   node orchestrator/tools/dsh-deliver.mjs send --new [--cwd <dir>] --text "..." [--mode queue]
 *   ... [--text-file <path>] [--base <url>] [--token-file <path>] [--log <path>] [--timeout <ms>]
 *
 * Exit codes: 0 ok, 1 rpc/business failure, 2 authentication unavailable, 3 usage error.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
export const DEFAULT_BASE = 'http://127.0.0.1:3081';
export const DEFAULT_LOG = join(REPO_ROOT, 'orchestrator', 'run-events', 'supervisor', 'logs', 'dsh-web-lean.out.log');
export const DEFAULT_TOKEN_FILE = process.env.DSH_LEAN_TOKEN_FILE
  || resolve(REPO_ROOT, '..', 'local', 'dsh-runtime-logs', 'dsh-lean-token.txt');
const TOKEN_PATTERN = /token=([A-Za-z0-9_-]+)/g;

/** Collect the most recent distinct launch tokens: token file first, then log tail. */
export function readTokenCandidates({ tokenFile = DEFAULT_TOKEN_FILE, logFile = DEFAULT_LOG, limit = 8 } = {}) {
  const out = [];
  const push = (value) => {
    const token = String(value ?? '').trim();
    if (token && !out.includes(token) && out.length < limit) out.push(token);
  };
  if (tokenFile && existsSync(tokenFile)) push(readFileSync(tokenFile, 'utf8'));
  if (logFile && existsSync(logFile)) {
    const matches = [...readFileSync(logFile, 'utf8').matchAll(TOKEN_PATTERN)];
    for (let i = matches.length - 1; i >= 0 && out.length < limit; i -= 1) {
      push(matches[i][1]);
    }
  }
  return out;
}

/** Extract `name=value` pairs from one Set-Cookie header value or an array of them. */
export function cookieFromSetCookie(header) {
  const values = Array.isArray(header) ? header : header ? [header] : [];
  const pairs = [];
  for (const raw of values) {
    const first = String(raw).split(';', 1)[0]?.trim();
    if (first && first.includes('=')) pairs.push(first);
  }
  return pairs.join('; ');
}

/** The HTTP RPC envelope accepted by dsh's shared /api FetchHandler. */
export function buildEnvelope({ rpcId, endpoint, args }) {
  return { type: 'client-request', rpcId, method: endpoint, payload: { args } };
}

/** `/api/` + endpoint, keeping namespace/method as two path segments. */
export function endpointPath(base, endpoint) {
  return `${String(base).replace(/\/+$/, '')}/api/${endpoint}`;
}

/**
 * Exchange a launch token for the signed browser cookie.
 * Tries candidates newest-first and stops at the first 200.
 * @returns {Promise<{token: string, cookie: string}>}
 */
export async function authenticate({ base = DEFAULT_BASE, candidates, fetchImpl = fetch, timeoutMs = 5000 }) {
  for (const token of candidates) {
    const res = await fetchImpl(`${String(base).replace(/\/+$/, '')}/?token=${encodeURIComponent(token)}`, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const okStatus = (res.status >= 200 && res.status < 400);
    if (okStatus) {
      const header = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : res.headers.get('set-cookie');
      const cookie = cookieFromSetCookie(header);
      if (!cookie) throw new Error(`index answered ${res.status} but no session cookie was returned`);
      return { token, cookie };
    }
  }
  const err = new Error(`dsh at ${base} rejected every recent launch token (${candidates.length} tried)`);
  err.code = 'auth';
  throw err;
}

/**
 * One unary RPC. Returns the `{ ok, value | error }` result envelope.
 */
export async function rpc({ base = DEFAULT_BASE, cookie, endpoint, args = {}, rpcId = `dsh-deliver-${Date.now()}`, fetchImpl = fetch, timeoutMs = 30000 }) {
  const res = await fetchImpl(endpointPath(base, endpoint), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(buildEnvelope({ rpcId, endpoint, args })),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (res.status !== 200) {
    const err = new Error(`HTTP ${res.status} from ${endpoint}: ${text.slice(0, 300)}`);
    err.code = res.status === 401 ? 'auth' : 'http';
    throw err;
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`non-JSON response from ${endpoint}: ${text.slice(0, 300)}`);
  }
  return body.result ?? { ok: false, error: { code: 'gateway/bad-response', message: 'missing result envelope' } };
}

/** Throw a readable error when an RPC result is a failure envelope. */
export function unwrap(result) {
  if (result?.ok) return result.value;
  const error = result?.error ?? {};
  const err = new Error(`${error.code ?? 'rpc/error'}: ${error.message ?? 'unknown failure'}`);
  err.code = error.code;
  err.details = error.details;
  throw err;
}

function parseArgv(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (!item.startsWith('--')) {
      opts._.push(item);
      continue;
    }
    const key = item.slice(2);
    if (['json', 'new', 'help'].includes(key)) {
      opts[key] = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`missing value for --${key}`);
    opts[key] = value;
    i += 1;
  }
  return opts;
}

function usage() {
  return [
    'usage:',
    '  dsh-deliver.mjs list [--json]',
    '  dsh-deliver.mjs read --session <id> [--turns N] [--json]',
    '  dsh-deliver.mjs send --session <id> --text "..." [--mode queue|steer]',
    '  dsh-deliver.mjs send --new [--cwd <dir>] --text "..." [--mode queue]',
    'options: --text-file <path> --base <url> --token-file <path> --log <path> --timeout <ms>',
  ].join('\n');
}

function shortText(value, max = 400) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function findSession(items, sessionId) {
  const row = (items ?? []).find((item) => item.sessionId === sessionId);
  if (!row) throw new Error(`session not found: ${sessionId}`);
  return row;
}

async function main() {
  const opts = parseArgv(process.argv.slice(2));
  const command = opts._[0];
  if (!command || command === 'help' || opts.help) {
    console.log(usage());
    return 0;
  }
  const base = opts.base ?? process.env.DSH_BASE_URL ?? DEFAULT_BASE;
  const timeoutMs = Number(opts.timeout ?? 30000);
  const candidates = readTokenCandidates({
    tokenFile: opts['token-file'] ?? DEFAULT_TOKEN_FILE,
    logFile: opts.log ?? DEFAULT_LOG,
  });
  if (!candidates.length) {
    throw Object.assign(new Error('no launch token candidates found; pass --token-file or --log'), { code: 'auth' });
  }
  const { cookie } = await authenticate({ base, candidates, timeoutMs: Math.min(timeoutMs, 10000) });
  const call = (endpoint, args) => rpc({ base, cookie, endpoint, args, timeoutMs });

  if (command === 'list') {
    const value = unwrap(await call('session/list', { _request: {} }));
    const items = value.items ?? [];
    if (opts.json) {
      console.log(JSON.stringify(items, null, 2));
      return 0;
    }
    for (const item of items) {
      const title = item.projections?.values?.title ?? '';
      console.log(`${item.sessionId}  running=${item.running}  ${shortText(title, 80)}  cwd=${item.cwd ?? ''}`);
    }
    console.log(`# ${items.length} session(s)`);
    return 0;
  }

  if (command === 'read') {
    if (!opts.session) throw new Error('read requires --session <id>');
    const turns = Math.max(1, Number(opts.turns ?? 3));
    const value = unwrap(await call('session/list', { _request: {} }));
    const row = findSession(value.items, opts.session);
    const outline = row.projections?.values?.turnOutline ?? [];
    if (opts.json) {
      console.log(JSON.stringify({ sessionId: row.sessionId, running: row.running, title: row.projections?.values?.title, turns: outline.slice(-turns) }, null, 2));
      return 0;
    }
    console.log(`${row.sessionId}  running=${row.running}  title=${shortText(row.projections?.values?.title, 100)}`);
    for (const turn of outline.slice(-turns)) {
      console.log(`--- turn ${turn.turn} (seq ${turn.seq}) ---`);
      console.log(`prompt:   ${shortText(turn.prompt)}`);
      console.log(`response: ${shortText(turn.response)}`);
    }
    return 0;
  }

  if (command === 'send') {
    let text = opts.text;
    if (opts['text-file']) text = readFileSync(opts['text-file'], 'utf8');
    if (!text) throw new Error('send requires --text or --text-file');
    const mode = opts.mode ?? 'queue';
    if (!['queue', 'steer'].includes(mode)) throw new Error(`--mode must be queue or steer, got ${mode}`);
    let sessionId = opts.session;
    if (opts.new) {
      const created = unwrap(await call('session/create', { request: { cwd: opts.cwd ?? REPO_ROOT } }));
      sessionId = created.sessionId;
    }
    if (!sessionId) throw new Error('send requires --session <id> or --new');
    const requestId = opts['request-id'] ?? `dsh-deliver-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const value = unwrap(await call('session/prompt', {
      request: { requestId, sessionId, mode, content: [{ type: 'text', text }] },
    }));
    console.log(JSON.stringify({ ok: true, sessionId, requestId, ...value }));
    return 0;
  }

  throw new Error(`unknown command: ${command}\n${usage()}`);
}

const invokedDirectly = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(`[dsh-deliver] ${error.message}`);
    process.exitCode = error.code === 'auth' ? 2 : error.code === 'usage' ? 3 : 1;
  });
}
