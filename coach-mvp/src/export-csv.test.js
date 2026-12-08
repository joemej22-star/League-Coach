'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { toCsv, csvCell } = require('./export-csv');

test('csvCell quotes special characters and defuses formulas', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('@cmd'), "'@cmd");
  assert.equal(csvCell(-5), '-5');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(undefined), '');
});

test('toCsv writes a header and one row per match', () => {
  const csv = toCsv([{
    endedAt: Date.UTC(2026, 11, 8, 0, 0, 0),
    champion: 'Ahri',
    position: 'MIDDLE',
    gameMode: 'CLASSIC',
    result: 'Win',
    duration: '31:05',
    last: { kda: '8/2/9', cs: 240 },
    csAt10: 78,
    csAt15: null,
    visionPerMinute: 1.2,
    peakUnspentGold: 2100,
    deathTimes: ['9:30', '14:00'],
    focus: 'Ward, then recall',
    focusFollowed: 'partly',
    endReason: 'game_end_event'
  }]);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Date,Champion,Position,Mode,Result,Duration,KDA,CS,CS@10,CS@15,/);
  assert.equal(lines[1], '2026-12-08T00:00:00.000Z,Ahri,MIDDLE,CLASSIC,Win,31:05,8/2/9,240,78,,1.2,2100,9:30 14:00,"Ward, then recall",partly,yes');
});

test('toCsv handles empty history and partial captures', () => {
  assert.equal(toCsv([]).trim().split('\r\n').length, 1);
  assert.match(toCsv([{ endReason: 'connection_lost_unconfirmed' }]), /,no\r\n$/);
});
