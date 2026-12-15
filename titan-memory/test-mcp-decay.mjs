// T-400: MCP memory_recall 必须支持 decay/explain，对齐 CLI 的 freshness 通道。
// T-595 分诊：旧版读真实 HOME 的共享记忆库（SYSTEM 会话 HOME=systemprofile 时 ENOENT
// → 环境依赖红）。改为测试自建临时库并注入 TITAN_MEMORY_FILE，不碰用户真实记忆。
import { test } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(HERE, 'server.mjs');
const WS = path.resolve(HERE, '..');
const WS_NORM = process.platform === 'win32' ? WS.split('/').join('\\') : WS;

// 三个年龄档的事实，保证 decay 输出至少出现一个 band（fresh/aging/stale）。
const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const FIXTURE_FACTS = {
  't595-fresh': { kind: 'fact', text: 'fresh fixture fact about decay', tags: ['fixture'], age: 1 * DAY },
  't595-aging': { kind: 'fact', text: 'aging fixture fact about freshness', tags: ['fixture'], age: 45 * DAY },
  't595-stale': { kind: 'fact', text: 'stale fixture fact about recall', tags: ['fixture'], age: 300 * DAY }
};

function makeMemoryFixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'titan-mcp-decay-'));
  const file = path.join(dir, 'dsh_memory.json');
  const facts = {};
  let seq = 0;
  for (const [id, f] of Object.entries(FIXTURE_FACTS)) {
    seq += 1;
    const updatedAt = NOW - f.age;
    facts[id] = {
      id, workspacePath: WS_NORM, kind: f.kind, text: f.text, tags: f.tags,
      sessionId: 'mcp:test', seq, createdAt: updatedAt, updatedAt, state: 'active'
    };
  }
  writeFileSync(file, JSON.stringify({ tables: { facts, profiles: {} } }, null, 2), 'utf8');
  return { dir, file };
}

const MEM = makeMemoryFixture();
process.on('exit', () => { try { rmSync(MEM.dir, { recursive: true, force: true }); } catch { /* best effort */ } });

async function rpc(frames) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [SERVER], {
      cwd: WS,
      env: { ...process.env, TITAN_WORKSPACE: WS, TITAN_CLIENT: 'test', TITAN_MEMORY_FILE: MEM.file },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', () => {
      const msgs = out.split('\n').filter(Boolean).map(l => {
        try { return JSON.parse(l); } catch { return null; }
      }).filter(Boolean);
      resolve({ msgs, err });
    });
    for (const f of frames) p.stdin.write(JSON.stringify(f) + '\n');
    p.stdin.end();
  });
}

function textOf(msg) {
  return (msg?.result?.content || []).map(c => c.text || '').join('\n');
}

test('MCP tools/list: memory_recall 暴露 decay/explain 参数', async () => {
  const { msgs } = await rpc([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }]);
  const resp = msgs.find(m => m.id === 1);
  assert.ok(resp, 'server must reply to tools/list');
  const tool = (resp.result?.tools || []).find(t => t.name === 'memory_recall');
  assert.ok(tool, 'memory_recall tool must be visible');
  const props = tool.inputSchema?.properties || {};
  assert.ok(props.decay, 'memory_recall must declare decay');
  assert.ok(props.explain, 'memory_recall must declare explain');
});

test('MCP memory_recall decay=true 返回带 freshness 带权排序', async () => {
  const { msgs } = await rpc([{
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'memory_recall', arguments: { decay: true, explain: true, limit: 3 } }
  }]);
  const resp = msgs.find(m => m.id === 2);
  assert.ok(resp, 'server must reply to tools/call');
  const text = textOf(resp);
  assert.match(text, /\[(fresh|aging|stale) mult=\d+\.\d+ score=/, 'decay output must carry band/mult/score');
});

test('MCP memory_recall 默认行为不变（非 decay 走原 recall）', async () => {
  const { msgs } = await rpc([{
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'memory_recall', arguments: { limit: 2 } }
  }]);
  const resp = msgs.find(m => m.id === 3);
  const text = textOf(resp);
  assert.match(text, /fact\(s\) in /, 'default recall keeps original header');
  assert.doesNotMatch(text, /\[fresh mult=/, 'default recall must not print decay bands');
});
