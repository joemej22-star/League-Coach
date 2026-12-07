'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { findActivePlayer, formatGameTime, normalizeGameData } = require('./game-data');

const sample = {
  activePlayer: {
    summonerName: 'Riot Tuxedo',
    riotId: 'Riot Tuxedo#TXC1',
    level: 8,
    currentGold: 1240,
    championStats: { currentHealth: 700.4, maxHealth: 1000 }
  },
  gameData: { gameMode: 'CLASSIC', mapName: 'Summoner\'s Rift', gameTime: 600 },
  allPlayers: [{
    summonerName: 'Riot Tuxedo',
    championName: 'Ahri',
    position: 'MIDDLE',
    isDead: false,
    scores: { kills: 3, deaths: 1, assists: 4, creepScore: 82 },
    items: [
      { itemID: 1056, displayName: 'Doran\'s Ring', count: 1 },
      { itemID: 2003, displayName: 'Health Potion', count: 2 },
      { itemID: 0, displayName: 'Empty Slot', count: 0 }
    ]
  }]
};

test('formats game time as minutes and seconds', () => {
  assert.equal(formatGameTime(0), '0:00');
  assert.equal(formatGameTime(65.9), '1:05');
  assert.equal(formatGameTime(-5), '0:00');
});

test('normalizes the active player and calculates CS per minute', () => {
  const state = normalizeGameData(sample, 123456);
  assert.equal(state.connected, true);
  assert.equal(state.capturedAt, 123456);
  assert.equal(state.champion, 'Ahri');
  assert.equal(state.position, 'MIDDLE');
  assert.equal(state.gameTime, '10:00');
  assert.equal(state.gold, 1240);
  assert.equal(state.kills, 3);
  assert.equal(state.cs, 82);
  assert.equal(state.csPerMinute, 8.2);
  assert.equal(state.healthPercent, 70);
  assert.deepEqual(state.items, [
    { name: 'Doran\'s Ring', count: 1 },
    { name: 'Health Potion', count: 2 }
  ]);
});

test('does not guess which player is active when the names do not match', () => {
  const changed = structuredClone(sample);
  changed.allPlayers[0].summonerName = 'Someone Else';
  const state = normalizeGameData(changed);
  assert.equal(state.champion, 'Unknown champion');
  assert.equal(state.kills, 0);
  assert.deepEqual(state.items, []);
});

test('rejects invalid game data', () => {
  assert.throws(() => normalizeGameData(null), /invalid game-data/i);
  assert.throws(() => normalizeGameData({ gameData: {}, allPlayers: [] }), /active player/i);
});


test('prefers exact Riot ID when players share the same game name', () => {
  const players = [
    { riotId: 'SameName#AAAA', riotIdGameName: 'SameName', championName: 'Ahri' },
    { riotId: 'SameName#BBBB', riotIdGameName: 'SameName', championName: 'Lux' }
  ];
  const found = findActivePlayer({ riotId: 'SameName#BBBB', riotIdGameName: 'SameName' }, players);
  assert.equal(found.championName, 'Lux');
});

test('does not guess when only a duplicated Riot game name is available', () => {
  const players = [
    { riotId: 'SameName#AAAA', riotIdGameName: 'SameName' },
    { riotId: 'SameName#BBBB', riotIdGameName: 'SameName' }
  ];
  assert.equal(findActivePlayer({ riotIdGameName: 'SameName' }, players), null);
});

test('caps health percentage at 100', () => {
  const changed = structuredClone(sample);
  changed.activePlayer.championStats.currentHealth = 1200;
  assert.equal(normalizeGameData(changed).healthPercent, 100);
});

test('reads vision (ward) score and defaults to 0', () => {
  const withVision = structuredClone(sample);
  withVision.allPlayers[0].scores.wardScore = 12.4;
  assert.equal(normalizeGameData(withVision).visionScore, 12);
  assert.equal(normalizeGameData(sample).visionScore, 0);
});
