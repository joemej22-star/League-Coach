'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  mergeImportedMatches,
  sanitizeImportedMatch,
  normalizeHistoryLimit,
  cleanFocus,
  cleanFocusRating,
  createMatch,
  finishMatch,
  getGameEndResult,
  isGameEndEvent,
  isNewMatch,
  previousMatchLines,
  recentMatchLines,
  recordSample,
  shouldFinalizeDisconnectedMatch,
  shouldRecordSample,
  summarizeMatch
} = require('./match-recorder');

function state(overrides = {}) {
  return {
    capturedAt: 1000,
    gameTimeSeconds: 60,
    gameTime: '1:00',
    champion: 'Ahri',
    position: 'MIDDLE',
    summoner: 'Player#1234',
    gameMode: 'CLASSIC',
    mapName: 'Summoner\'s Rift',
    level: 3,
    gold: 500,
    kills: 0,
    deaths: 0,
    assists: 0,
    cs: 12,
    csPerMinute: 12,
    healthPercent: 90,
    items: [{ name: 'Doran\'s Ring', count: 1 }],
    ...overrides
  };
}

test('creates a match and records the first sample', () => {
  const match = createMatch(state(), 1000);
  assert.equal(match.status, 'recording');
  assert.equal(recordSample(match, state()), true);
  assert.equal(match.samples.length, 1);
  assert.equal(match.samples[0].gameTime, '1:00');
  assert.equal(match.samples[0].cs, 12);
});

test('records only after the sampling interval unless forced', () => {
  const match = createMatch(state(), 1000);
  recordSample(match, state());
  assert.equal(shouldRecordSample(match, state({ gameTimeSeconds: 80 })), false);
  assert.equal(recordSample(match, state({ gameTimeSeconds: 80 })), false);
  assert.equal(recordSample(match, state({ gameTimeSeconds: 90 })), true);
  assert.equal(match.samples.length, 2);
});

test('summarizes the player-owned match stats', () => {
  const match = createMatch(state(), 1000);
  recordSample(match, state());
  recordSample(match, state({
    capturedAt: 31000,
    gameTimeSeconds: 90,
    gameTime: '1:30',
    gold: 900,
    kills: 1,
    deaths: 1,
    assists: 2,
    cs: 25,
    csPerMinute: 16.7
  }));
  const summary = summarizeMatch(finishMatch(match, 32000));
  assert.equal(summary.champion, 'Ahri');
  assert.equal(summary.duration, '1:30');
  assert.equal(summary.csGained, 13);
  assert.equal(summary.deathsAdded, 1);
  assert.equal(summary.last.kda, '1/1/2');
  assert.equal(summary.endReason, 'connection_lost');
});

test('detects the game end event', () => {
  assert.equal(isGameEndEvent({ events: { Events: [{ EventName: 'GameStart' }] } }), false);
  assert.equal(isGameEndEvent({ events: { Events: [{ EventName: 'GameEnd' }] } }), true);
});

test('detects a new match when the game timer resets', () => {
  const match = createMatch(state({ gameTimeSeconds: 1200 }), 1000);
  assert.equal(isNewMatch(match, state({ gameTimeSeconds: 10 })), true);
  assert.equal(isNewMatch(match, state({ gameTimeSeconds: 1190 })), false);
});


test('keeps the saved timeline capped and excludes the Riot ID from the AI summary', () => {
  const match = createMatch(state({ summoner: 'PrivateName#TAG' }), 1000);
  for (let i = 0; i < 155; i += 1) {
    recordSample(match, state({
      capturedAt: 1000 + i * 30000,
      gameTimeSeconds: 60 + i * 30,
      gameTime: `${Math.floor((60 + i * 30) / 60)}:${String((60 + i * 30) % 60).padStart(2, '0')}`,
      cs: 12 + i
    }), true);
  }
  assert.equal(match.samples.length, 150);
  const summary = summarizeMatch(finishMatch(match, 999999));
  assert.equal(Object.hasOwn(summary, 'summoner'), false);
});


test('waits for the full disconnect grace period before finalizing a saved session', () => {
  const match = createMatch(state(), 1000);
  match.lastSeenAt = 5000;
  assert.equal(shouldFinalizeDisconnectedMatch(match, 64999, 60000), false);
  assert.equal(shouldFinalizeDisconnectedMatch(match, 65000, 60000), true);
  assert.equal(shouldFinalizeDisconnectedMatch(null, 65000, 60000), false);
});

test('labels a disconnect-ended capture as unconfirmed', () => {
  const match = createMatch(state(), 1000);
  recordSample(match, state());
  const summary = summarizeMatch(finishMatch(match, 5000, 'connection_lost_unconfirmed'));
  assert.equal(summary.endReason, 'connection_lost_unconfirmed');
});

function matchWith(points) {
  const match = createMatch(state(), 1000);
  for (const [seconds, cs, deaths] of points) {
    recordSample(match, state({
      gameTimeSeconds: seconds,
      gameTime: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
      cs,
      deaths
    }), true);
  }
  return match;
}

test('getGameEndResult reads Win/Loss from the GameEnd event', () => {
  const make = (Result) => ({ events: { Events: [{ EventName: 'GameEnd', Result }] } });
  assert.equal(getGameEndResult(make('Win')), 'Win');
  assert.equal(getGameEndResult(make('Lose')), 'Loss');
  assert.equal(getGameEndResult(make('Weird')), null);
  assert.equal(getGameEndResult({ events: { Events: [] } }), null);
  assert.equal(getGameEndResult(null), null);
});

test('finishMatch stores the result and summary exposes it', () => {
  const match = matchWith([[60, 5, 0]]);
  const done = finishMatch(match, 2000, 'game_end_event', 'Win');
  assert.equal(done.result, 'Win');
  assert.equal(summarizeMatch(done).result, 'Win');
  assert.equal(summarizeMatch(finishMatch(match, 2000)).result, null);
});

test('summary reports CS at 10/15 and death times from samples', () => {
  const summary = summarizeMatch(matchWith([
    [570, 70, 0], [600, 76, 0], [630, 80, 1], [900, 120, 1], [930, 124, 3]
  ]));
  assert.equal(summary.csAt10, 76);
  assert.equal(summary.csAt15, 120);
  assert.deepEqual(summary.deathTimes, ['10:30', '15:30', '15:30']);
});

test('summary does not invent benchmarks for short recordings', () => {
  const summary = summarizeMatch(matchWith([[60, 5, 0], [90, 8, 0]]));
  assert.equal(summary.csAt10, null);
  assert.equal(summary.csAt15, null);
  assert.deepEqual(summary.deathTimes, []);
});

test('previousMatchLines returns older full captures only, newest first, max 3', () => {
  const make = (id, reason) => ({ ...matchWith([[60, 5, 0]]), id, endReason: reason });
  const history = [
    make('a', 'game_end_event'), make('b', 'game_end_event'), make('c', 'connection_lost_unconfirmed'),
    make('d', 'game_end_event'), make('e', 'game_end_event'), make('f', 'game_end_event')
  ];
  assert.equal(previousMatchLines(history, 'a').length, 3);
  assert.equal(previousMatchLines(history, 'b').length, 3);
  assert.equal(previousMatchLines(history, 'e').length, 1);
  assert.deepEqual(previousMatchLines(history, 'f'), []);
  assert.deepEqual(previousMatchLines(history, 'missing'), []);
  assert.equal(previousMatchLines(history, 'a')[0].kda, '0/0/0');
});

test('summary reports vision score and per-minute rate; old samples give null', () => {
  const match = createMatch(state(), 1000);
  recordSample(match, state({ gameTimeSeconds: 600, gameTime: '10:00', visionScore: 15 }), true);
  const summary = summarizeMatch(match);
  assert.equal(summary.visionScore, 15);
  assert.equal(summary.visionPerMinute, 1.5);

  const old = createMatch(state(), 1000);
  recordSample(old, state({ gameTimeSeconds: 600, gameTime: '10:00' }), true);
  delete old.samples[0].visionScore;
  assert.equal(summarizeMatch(old).visionScore, null);
  assert.equal(summarizeMatch(old).visionPerMinute, null);
});

test('summary reports peak unspent gold and how many snapshots held 1500+', () => {
  const match = createMatch(state(), 1000);
  for (const [seconds, gold] of [[30, 500], [60, 1700], [90, 2300], [120, 300]]) {
    recordSample(match, state({ gameTimeSeconds: seconds, gameTime: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`, gold }), true);
  }
  const summary = summarizeMatch(match);
  assert.equal(summary.peakUnspentGold, 2300);
  assert.equal(summary.peakUnspentGoldTime, '1:30');
  assert.equal(summary.highGoldSnapshots, 2);
});

test('cleanFocus trims, collapses whitespace and caps length', () => {
  assert.equal(cleanFocus('  spend   gold\nearlier '), 'spend gold earlier');
  assert.equal(cleanFocus(null), '');
  assert.equal(cleanFocus('x'.repeat(500)).length, 120);
});

test('match stores the focus it started with and the summary exposes it', () => {
  const match = createMatch(state(), 1000, '  ward more ');
  assert.equal(match.focus, 'ward more');
  recordSample(match, state(), true);
  assert.equal(summarizeMatch(match).focus, 'ward more');
  const none = createMatch(state(), 1000);
  recordSample(none, state(), true);
  assert.equal(summarizeMatch(none).focus, '');
});

test('recentMatchLines skips partial captures and respects the limit', () => {
  const make = (id, reason) => ({ ...matchWith([[60, 5, 0]]), id, endReason: reason });
  const history = [make('a', 'game_end_event'), make('b', 'connection_lost_unconfirmed'), make('c', 'game_end_event'), make('d', 'game_end_event')];
  assert.equal(recentMatchLines(history).length, 3);
  assert.equal(recentMatchLines(history, 2).length, 2);
  assert.deepEqual(recentMatchLines(null), []);
});

test('focus rating is kept only for known values and only when a focus was set', () => {
  assert.equal(cleanFocusRating('yes'), 'yes');
  assert.equal(cleanFocusRating('maybe'), '');
  assert.equal(cleanFocusRating(undefined), '');
  const withFocus = createMatch(state(), 1000, 'ward more');
  recordSample(withFocus, state(), true);
  withFocus.focusFollowed = 'partly';
  assert.equal(summarizeMatch(withFocus).focusFollowed, 'partly');
  const noFocus = createMatch(state(), 1000);
  recordSample(noFocus, state(), true);
  noFocus.focusFollowed = 'yes';
  assert.equal(summarizeMatch(noFocus).focusFollowed, '');
});

test('history limit accepts only 10, 25 or 50', () => {
  assert.equal(normalizeHistoryLimit(25), 25);
  assert.equal(normalizeHistoryLimit('50'), 50);
  assert.equal(normalizeHistoryLimit(7), 10);
  assert.equal(normalizeHistoryLimit(1000), 10);
  assert.equal(normalizeHistoryLimit(undefined), 10);
});

const backupMatch = (id, endedAt, extra = {}) => ({
  id, startedAt: endedAt - 1000, endedAt, champion: 'Ahri', result: 'Win', samples: [{ gameTimeSeconds: 60, gameTime: '1:00', cs: 5 }], ...extra
});

test('sanitizeImportedMatch rebuilds known fields and rejects unusable data', () => {
  assert.equal(sanitizeImportedMatch(null), null);
  assert.equal(sanitizeImportedMatch({ id: 5, samples: [{}] }), null);
  assert.equal(sanitizeImportedMatch({ id: 'x', samples: [] }), null);
  assert.equal(sanitizeImportedMatch({ id: 'x', samples: ['bad'] }), null);
  const clean = sanitizeImportedMatch(backupMatch('x', 5000, {
    result: 'Hacked', focus: '  a   b ', focusFollowed: 'maybe', notes: 'n'.repeat(5000), review: 'ok', evil: '<script>', __proto__: { polluted: true }
  }));
  assert.equal(clean.result, null);
  assert.equal(clean.focus, 'a b');
  assert.equal(clean.focusFollowed, '');
  assert.equal(clean.notes.length, 900);
  assert.equal(clean.review, 'ok');
  assert.equal(clean.evil, undefined);
  assert.equal(clean.samples[0].cs, 5);
  assert.equal(clean.status, 'completed');
  assert.equal(summarizeMatch(clean).duration, '1:00');
});

test('mergeImportedMatches adds only unknown ids, newest first, within the limit', () => {
  const existing = [backupMatch('b', 2000), backupMatch('a', 1000)];
  const merged = mergeImportedMatches(existing, [backupMatch('a', 1000), backupMatch('c', 3000), { id: 'bad' }]);
  assert.deepEqual(merged.history.map((m) => m.id), ['c', 'b', 'a']);
  assert.equal(merged.added, 1);
  assert.equal(merged.skipped, 2);
  const capped = mergeImportedMatches(existing, [backupMatch('c', 3000), backupMatch('d', 4000)], 3);
  assert.deepEqual(capped.history.map((m) => m.id), ['d', 'c', 'b']);
  assert.equal(capped.added, 2);
  assert.deepEqual(mergeImportedMatches(null, null).history, []);
});
