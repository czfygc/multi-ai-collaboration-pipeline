// orchestrator/test/helpers/asset-index-fixture.mjs — T-677 共享夹具
//
// asset-index.test.mjs 与 asset-index-verify.test.mjs 原先各有一份 makeRepo
// 脚手架（mkdtemp + mkdir + write）。这里收敛为一份：files 是「相对路径 → 内容」，
// 字符串原样写入，其它值按 JSON 写入（便于造台账快照）。
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

export function makeAssetRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'asset-fixture-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, ...rel.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
  }
  return root;
}
