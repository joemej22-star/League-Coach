'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getNudges, normalizeNudgeSettings } = require('./nudges');

const base = { gold: 500, position: 'MIDDLE', gameTimeSeconds: 900, csPerMinute: 7 };

test('no nudges for a healthy state or missing state', () => {
  assert.deepEqual(getNudges(base), []);
  assert.deepEqual(getNudges(null), []);
});

test('nudges when holding 2000+ gold', () => {
  assert.deepEqual(getNudges({ ...base, gold: 2450 }), ['You are holding 2,450 unspent gold.']);
  assert.deepEqual(getNudges({ ...base, gold: 1999 }), []);
});

test('CS pace nudge applies only to laners after 10 minutes', () => {
  assert.deepEqual(getNudges({ ...base, csPerMinute: 4.2 }), ['Your CS pace is 4.2/min.']);
  assert.deepEqual(getNudges({ ...base, csPerMinute: 4.2, gameTimeSeconds: 540 }), []);
  assert.deepEqual(getNudges({ ...base, csPerMinute: 4.2, position: 'UTILITY' }), []);
  assert.deepEqual(getNudges({ ...base, csPerMinute: 4.2, position: 'JUNGLE' }), []);
});

test('death-count nudge uses snapshots from the last 4 minutes only', () => {
  const samples = [
    { gameTimeSeconds: 600, deaths: 0 },
    { gameTimeSeconds: 720, deaths: 1 },
    { gameTimeSeconds: 840, deaths: 1 }
  ];
  const now = { ...base, gameTimeSeconds: 850, deaths: 4 };
  assert.deepEqual(getNudges(now, samples), ['You have died 3 times in the last 4 minutes.']);
  // Window starts at 610s, so the 600s snapshot (0 deaths) is ignored: 3 - 1 = 2.
  assert.deepEqual(getNudges({ ...now, deaths: 3 }, samples), []);
  assert.deepEqual(getNudges(now, []), []);
  assert.deepEqual(getNudges(now), []);
});

test('settings can switch reminders off and change the gold threshold', () => {
  const rich = { ...base, gold: 1200, csPerMinute: 3, deaths: 4 };
  const samples = [{ gameTimeSeconds: 700, deaths: 0 }];
  assert.deepEqual(getNudges(rich, samples, { gold: true, goldAt: 1000, cs: false, deaths: false }), ['You are holding 1,200 unspent gold.']);
  assert.deepEqual(getNudges(rich, samples, { gold: false, cs: false, deaths: false }), []);
  assert.equal(getNudges(rich, samples, { cs: false, deaths: false }).length, 0);
  assert.equal(getNudges(rich, samples).length, 2);
});

test('normalizeNudgeSettings clamps and falls back to defaults', () => {
  assert.deepEqual(normalizeNudgeSettings(), { gold: true, goldAt: 2000, cs: true, deaths: true });
  assert.equal(normalizeNudgeSettings({ goldAt: 10 }).goldAt, 500);
  assert.equal(normalizeNudgeSettings({ goldAt: 99999 }).goldAt, 6000);
  assert.equal(normalizeNudgeSettings({ goldAt: 'abc' }).goldAt, 2000);
  assert.equal(normalizeNudgeSettings({ gold: false }).gold, false);
  assert.equal(normalizeNudgeSettings({ gold: 0 }).gold, true);
});
