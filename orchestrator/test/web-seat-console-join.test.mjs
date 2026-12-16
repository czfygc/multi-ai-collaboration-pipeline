import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const SRC = process.env.WEB_SEAT_CONSOLE_PATH || 'orchestrator/web-seat-console.mjs';

test('T-448: web-seat-console.mjs 无裸 join(，路径拼接一律 path.join', () => {
  const src = readFileSync(SRC, 'utf8');
  const bare = (src.match(/(?<!\.)\bjoin\s*\(/g) || []).length;
  const pathJoin = (src.match(/path\.join\s*\(/g) || []).length;
  assert.equal(bare, 0, `裸 join( 出现 ${bare} 次；path.join 出现 ${pathJoin} 次`);
  assert.ok(pathJoin >= 1, '未找到 path.join(，路径拼接可能被改回裸 join');
});

test('T-448: 1888 /api/status 可达时返回 200 且通道状态诚实', async (t) => {
  let res;
  try {
    res = await fetch('http://127.0.0.1:1888/api/status?seat=gemini', { signal: AbortSignal.timeout(15000) });
  } catch (e) {
    t.skip(`1888 控制台不可达，跳过活体探针：${e.message}`);
    return;
  }
  assert.equal(res.status, 200);
  const body = await res.json();
  // T-505 状态诚实可见：ok = checks.every(c => c.ok)（adapters/web-seat.mjs:539）。
  // gemini tab 按需创建（detail: "will be created on send"），未打开时 tab/editor 探针为 false
  // 是诚实状态，不是服务故障。故此处断言「通道健康 + 状态诚实」，而非「所有席位 tab 就绪」。
  // 9222 CDP 已废除（Muse 2026-12-12 裁定，T-593）：cdp_version 判据已从 testEnvironment 摘除，
  // 此处反向断言它不再出现，防止判据悄悄复活；channelState=ok 与 ok==checks.every 两项判据原样保留。
  assert.equal(body.channelState, 'ok', 'CDP 通道应健康');
  assert.ok(Array.isArray(body.checks), 'checks 应为数组');
  const cdp = body.checks.find((c) => c && c.id === 'cdp_version');
  assert.ok(!cdp, '9222 废除后 checks 不应再含 cdp_version 判据');
  assert.equal(body.ok, body.checks.every((c) => c.ok), 'ok 应为 checks 的诚实聚合');
});

test('T-512 ③定版：脚本入口 fail-fast [RETIRED]，不再监听 1888', () => {
  const r = spawnSync(process.execPath, [SRC], { encoding: 'utf8', timeout: 20000 });
  const out = (r.stderr || '') + (r.stdout || '');
  assert.equal(r.status, 2, `应 exit 2，实际 ${r.status}\n${out}`);
  assert.match(out, /\[RETIRED\] 9222\/1888 已于 2026-12-12 退役（T-593\/T-594）/, out);
  assert.doesNotMatch(out, /listening on/, `不得再监听端口\n${out}`);
});
