'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { championOptions, filterByChampion, summarizeProgress } = require('./progress');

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

test('champion options are distinct and sorted, and the filter keeps only that champion', () => {
  const history = [match({ champion: 'Lux' }), match({ champion: 'Ahri' }), match({ champion: 'Lux' }), { champion: '' }, null];
  assert.deepEqual(championOptions(history), ['Ahri', 'Lux']);
  assert.deepEqual(championOptions(null), []);
  assert.equal(filterByChampion(history, 'Lux').length, 2);
  assert.equal(filterByChampion(history, '').length, 5);
  assert.equal(filterByChampion(history, 'Zed').length, 0);
  const lux = summarizeProgress(filterByChampion([match({ champion: 'Lux', csAt10: 90 }), match({ champion: 'Ahri', csAt10: 50 })], 'Lux'));
  assert.equal(lux.rows.length, 1);
  assert.equal(lux.averages.cs10, 90);
});

test('recentVsEarlier compares the last 5 complete matches with the rest', () => {
  const { recentVsEarlier } = require('./progress');
  const mk = (cs10, deaths, partial = false) => ({ cs10, deaths, vision: 1, partial });
  const recent = [mk(70, 2), mk(70, 2), mk(70, 2), mk(70, 2), mk(70, 2)];
  const earlier = [mk(60, 5), mk(60, 5), mk(60, 5)];
  assert.equal(recentVsEarlier([...recent, ...earlier]), 'Last 5 vs earlier (3): CS@10 70 vs 60 (+10) · deaths 2 vs 5 (-3) · vision/min 1 vs 1 (0).');
  assert.equal(recentVsEarlier([...recent, ...earlier.slice(0, 2)]), '');
  assert.equal(recentVsEarlier([...recent, ...earlier.slice(0, 2), mk(1, 1, true)]), '');
  const result = summarizeProgress([{ champion: 'A', csAt10: 1, last: { kda: '1/1/1' } }]);
  assert.equal(result.trend, '');
});

test('recentForm lists the latest results newest first', () => {
  const { recentForm } = require('./progress');
  const row = (result, partial = false) => ({ result, partial });
  assert.equal(recentForm([row('Win'), row('Loss'), row('Win', true), row(null), row('Win')]), 'Recent form (newest first): W L W.');
  assert.equal(recentForm([row('Win')]), '');
  assert.equal(recentForm(new Array(15).fill(row('Loss'))), 'Recent form (newest first): L L L L L L L L L L.');
});
