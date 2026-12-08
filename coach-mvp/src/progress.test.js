'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { summarizeProgress } = require('./progress');

const match = (overrides) => ({
  champion: 'Ahri',
  result: 'Win',
  csAt10: 70,
  csAt15: 110,
  visionPerMinute: 1,
  last: { kda: '5/2/7' },
  endReason: 'game_end_event',
  ...overrides
});

test('empty or invalid history gives no rows and null averages', () => {
  const empty = summarizeProgress([]);
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(empty.averages, { cs10: null, cs15: null, deaths: null, vision: null, record: null, focus: null });
  assert.deepEqual(summarizeProgress(null).rows, []);
});

test('rows and averages come from complete matches only', () => {
  const { rows, averages } = summarizeProgress([
    match({}),
    match({ csAt10: 50, csAt15: null, result: 'Loss', last: { kda: '1/6/2' }, visionPerMinute: 0.5 }),
    match({ csAt10: 10, endReason: 'connection_lost_unconfirmed', result: null })
  ]);
  assert.equal(rows.length, 3);
  assert.equal(rows[2].partial, true);
  assert.equal(rows[0].deaths, 2);
  assert.equal(averages.cs10, 60);
  assert.equal(averages.cs15, 110);
  assert.equal(averages.deaths, 4);
  assert.equal(averages.vision, 0.75);
  assert.equal(averages.record, '1W 1L');
});

test('missing values stay null instead of becoming 0', () => {
  const { rows } = summarizeProgress([match({ csAt10: null, visionPerMinute: undefined, last: {} })]);
  assert.equal(rows[0].cs10, null);
  assert.equal(rows[0].vision, null);
  assert.equal(rows[0].deaths, null);
});

test('focus ratings are totalled from complete matches only', () => {
  const { averages } = summarizeProgress([
    match({ focusFollowed: 'yes' }),
    match({ focusFollowed: 'partly' }),
    match({ focusFollowed: 'no', endReason: 'connection_lost_unconfirmed' }),
    match({ focusFollowed: '' })
  ]);
  assert.equal(averages.focus, '1 yes, 1 partly, 0 no');
  assert.equal(summarizeProgress([match({})]).averages.focus, null);
});
