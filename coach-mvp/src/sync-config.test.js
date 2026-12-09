'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { describeSyncResult, normalizeServerUrl } = require('./sync-config');

test('accepts https addresses and strips any path', () => {
  assert.equal(normalizeServerUrl(' https://league-coach.onrender.com/some/page?x=1 '), 'https://league-coach.onrender.com');
  assert.equal(normalizeServerUrl('https://example.com:8443'), 'https://example.com:8443');
});

test('allows plain http only for this computer', () => {
  assert.equal(normalizeServerUrl('http://localhost:10000'), 'http://localhost:10000');
  assert.equal(normalizeServerUrl('http://127.0.0.1:3000/'), 'http://127.0.0.1:3000');
  assert.throws(() => normalizeServerUrl('http://example.com'), /https/);
});

test('rejects junk, other schemes and embedded credentials', () => {
  assert.throws(() => normalizeServerUrl(''), /full web service address/);
  assert.throws(() => normalizeServerUrl('not a url'), /full web service address/);
  assert.throws(() => normalizeServerUrl('ftp://example.com'), /https/);
  assert.throws(() => normalizeServerUrl('javascript:alert(1)'), /https/);
  assert.throws(() => normalizeServerUrl('https://user:pw@example.com'), /username/);
});

test('describeSyncResult is readable and tolerant', () => {
  assert.equal(describeSyncResult({ added: 2, updated: 1, total: 9 }), 'Synced: 2 new, 1 updated. 9 matches on the web service.');
  assert.match(describeSyncResult(null), /0 new, 0 updated/);
});

test('normalizeLastSync keeps only a valid record', () => {
  const { normalizeLastSync } = require('./sync-config');
  assert.equal(normalizeLastSync(null), null);
  assert.equal(normalizeLastSync({ at: 'x' }), null);
  assert.deepEqual(normalizeLastSync({ at: 5, ok: 1, message: 'a'.repeat(500) }), { at: 5, ok: false, message: 'a'.repeat(200) });
  assert.equal(normalizeLastSync({ at: 5, ok: true }).ok, true);
});

test('describeLastSync reads naturally for success and failure', () => {
  const { describeLastSync } = require('./sync-config');
  const now = 10 * 60 * 60 * 1000;
  assert.equal(describeLastSync(null, now), '');
  assert.equal(describeLastSync({ at: now - 20000, ok: true }, now), 'Last sync: just now, OK.');
  assert.equal(describeLastSync({ at: now - 5 * 60000, ok: true }, now), 'Last sync: 5 min ago, OK.');
  assert.equal(describeLastSync({ at: now - 3 * 3600000, ok: true }, now), 'Last sync: 3 h ago, OK.');
  assert.equal(describeLastSync({ at: 7 * 86400000, ok: true }, 10 * 86400000), 'Last sync: 3 days ago, OK.');
  assert.match(describeLastSync({ at: now - 60000, ok: false, message: 'rejected the token' }, now), /failed \(1 min ago\): rejected the token/);
});
