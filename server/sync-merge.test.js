'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeSyncedMatches } = require('./sync-merge');

const incoming = (id, endedAt, extra = {}) => ({
  id, startedAt: endedAt - 1000, endedAt, champion: 'Ahri',
  samples: [{ gameTimeSeconds: 60, gameTime: '1:00', cs: 5 }], ...extra
});

test('adds unknown matches newest first and skips unusable ones', () => {
  const merged = mergeSyncedMatches([], [incoming('a', 1000), incoming('b', 2000), { id: 'bad' }, null]);
  assert.deepEqual(merged.history.map((m) => m.id), ['b', 'a']);
  assert.deepEqual([merged.added, merged.updated, merged.skipped], [2, 0, 2]);
});

test('existing matches only get empty fields filled, never overwritten', () => {
  const existing = mergeSyncedMatches([], [incoming('a', 1000, { review: 'server review' })]).history;
  const merged = mergeSyncedMatches(existing, [
    incoming('a', 1000, { review: 'older desktop review', notes: 'desktop notes', focus: 'ward', focusFollowed: 'yes', result: 'Win' })
  ]);
  const match = merged.history[0];
  assert.equal(match.review, 'server review');
  assert.equal(match.notes, 'desktop notes');
  assert.equal(match.result, 'Win');
  assert.equal(merged.updated, 1);
  const again = mergeSyncedMatches(merged.history, [incoming('a', 1000, { notes: 'x' })]);
  assert.equal(again.history[0].notes, 'desktop notes');
  assert.equal(again.updated, 0);
  assert.equal(again.skipped, 1);
});

test('does not mutate the existing array and respects the limit', () => {
  const existing = mergeSyncedMatches([], [incoming('a', 1000)]).history;
  const snapshot = JSON.stringify(existing);
  mergeSyncedMatches(existing, [incoming('b', 2000, { notes: 'n' }), incoming('a', 1000, { notes: 'n' })]);
  assert.equal(JSON.stringify(existing), snapshot);
  const limited = mergeSyncedMatches(existing, [incoming('b', 2000), incoming('c', 3000)], 2);
  assert.deepEqual(limited.history.map((m) => m.id), ['c', 'b']);
});
