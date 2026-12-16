import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

describe('orchestrator/lib/history-locks.mjs', () => {
  let tempRoot;
  let prevTitanRoot;
  let historyLocks;

  before(async () => {
    prevTitanRoot = process.env.D_TITAN_ROOT;
    tempRoot = mkdtempSync(join(tmpdir(), 'history-locks-test-'));
    process.env.D_TITAN_ROOT = tempRoot;
    const bust = `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
    historyLocks = await import(`../lib/history-locks.mjs${bust}`);
  });

  after(() => {
    if (prevTitanRoot === undefined) {
      delete process.env.D_TITAN_ROOT;
    } else {
      process.env.D_TITAN_ROOT = prevTitanRoot;
    }
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('generateDispatchId returns a fresh 8-hex-char id avoiding existing reviews/<id>', () => {
    const id1 = historyLocks.generateDispatchId();
    assert.match(id1, /^[0-9a-f]{8}$/);

    // Create the reviews/<id1> directory so any subsequent id must not collide with it
    mkdirSync(join(tempRoot, 'reviews', id1), { recursive: true });
    const id2 = historyLocks.generateDispatchId();
    assert.match(id2, /^[0-9a-f]{8}$/);
    assert.notEqual(id2, id1);
    assert.equal(existsSync(join(tempRoot, 'reviews', id2)), false);
  });

  it('historyHasSha returns false when the history file is missing', () => {
    assert.equal(existsSync(join(tempRoot, 'dispatch-history.log')), false);
    assert.equal(historyLocks.historyHasSha('abc12345'), false);
  });

  it('appendDispatchHistory writes entries atomically and historyHasSha finds written SHAs', () => {
    const line1 = historyLocks.appendDispatchHistory(
      'deadbeef',
      'a1b2c3d4',
      '2026-12-16T07:00:00Z',
      1,
      'manual',
      'review'
    );
    assert.equal(line1, 'deadbeef a1b2c3d4 2026-12-16T07:00:00Z 1 manual review');
    assert.equal(historyLocks.historyHasSha('deadbeef'), true);
    assert.equal(historyLocks.historyHasSha('deadbee'), false);
    assert.equal(historyLocks.historyHasSha('cafebabe'), false);

    // Verify optional parent field and lock cleanup
    const line2 = historyLocks.appendDispatchHistory(
      'cafebabe',
      'e5f60718',
      '2026-12-16T07:05:00Z',
      2,
      'auto',
      'review',
      'a1b2c3d4'
    );
    assert.equal(line2, 'cafebabe e5f60718 2026-12-16T07:05:00Z 2 auto review P=a1b2c3d4');
    assert.equal(historyLocks.historyHasSha('cafebabe'), true);
    assert.equal(existsSync(join(tempRoot, 'dispatch-history.log.lock')), false);

    const logContent = readFileSync(join(tempRoot, 'dispatch-history.log'), 'utf8');
    assert.ok(logContent.includes(line1 + '\n'));
    assert.ok(logContent.includes(line2 + '\n'));
  });
});
