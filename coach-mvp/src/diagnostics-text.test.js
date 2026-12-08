'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { formatDiagnostics } = require('./diagnostics-text');
const { inspectRaw } = require('./game-data');

test('report shows live field checks when connected', () => {
  const text = formatDiagnostics({
    version: '3.0.0',
    connected: true,
    secondsAgo: 2,
    fields: { playerFound: true, hasCreepScore: true, hasWardScore: false, hasEvents: true, eventCount: 7 },
    history: []
  });
  assert.match(text, /League Coach 3\.0\.0/);
  assert.match(text, /connected \(updated 2s ago\)/);
  assert.match(text, /creepScore\) present: yes/);
  assert.match(text, /wardScore\) present: NO/);
  assert.match(text, /\(7 events so far\)/);
});

test('report counts saved matches that captured result and vision', () => {
  const text = formatDiagnostics({
    connected: false,
    history: [
      { result: 'Win', visionScore: 12, endReason: 'game_end_event' },
      { result: null, visionScore: 0, endReason: 'game_end_event' },
      { result: null, visionScore: null, endReason: 'connection_lost_unconfirmed' }
    ]
  });
  assert.match(text, /not connected/);
  assert.match(text, /Saved matches: 3 \(2 complete\)/);
  assert.match(text, /Win\/Loss captured: 1 of 2/);
  assert.match(text, /Vision score above 0: 1 of 2/);
});

test('inspectRaw reports field presence without exposing values', () => {
  const raw = {
    activePlayer: { summonerName: 'A' },
    allPlayers: [{ summonerName: 'A', scores: { creepScore: 5, wardScore: 0 } }],
    events: { Events: [{}, {}] }
  };
  assert.deepEqual(inspectRaw(raw), { playerFound: true, hasCreepScore: true, hasWardScore: true, hasEvents: true, eventCount: 2 });
  assert.deepEqual(inspectRaw({}), { playerFound: false, hasCreepScore: false, hasWardScore: false, hasEvents: false, eventCount: 0 });
  raw.allPlayers[0].scores = { creepScore: 5 };
  assert.equal(inspectRaw(raw).hasWardScore, false);
  assert.equal(JSON.stringify(inspectRaw(raw)).includes('"A"'), false);
});
