'use strict';

function normalizedIdentity(value) {
  return String(value || '').trim().toLocaleLowerCase();
}

function findActivePlayer(activePlayer, players) {
  if (!Array.isArray(players)) return null;

  // Prefer Riot ID (including tagline) to avoid confusing two players who
  // happen to share the same game name.
  const activeRiotId = normalizedIdentity(activePlayer?.riotId);
  if (activeRiotId) {
    const exact = players.find((player) => normalizedIdentity(player?.riotId) === activeRiotId);
    if (exact) return exact;
  }

  const activeSummonerName = normalizedIdentity(activePlayer?.summonerName);
  if (activeSummonerName) {
    const exact = players.find((player) => normalizedIdentity(player?.summonerName) === activeSummonerName);
    if (exact) return exact;
  }

  const activeGameName = normalizedIdentity(activePlayer?.riotIdGameName);
  if (activeGameName) {
    const matches = players.filter((player) => normalizedIdentity(player?.riotIdGameName) === activeGameName);
    if (matches.length === 1) return matches[0];
  }

  return null;
}

function numberOrZero(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function formatGameTime(seconds) {
  const total = Math.max(0, Math.floor(numberOrZero(seconds)));
  const minutes = Math.floor(total / 60);
  const remainder = total % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

function normalizeGameData(data, capturedAt = Date.now()) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('League returned an invalid game-data response.');
  }

  const active = data.activePlayer || {};
  const game = data.gameData || {};
  const players = Array.isArray(data.allPlayers) ? data.allPlayers : [];
  const me = findActivePlayer(active, players);

  if (!active.summonerName && !active.riotId && !me) {
    throw new Error('League is running, but the active player could not be identified.');
  }

  const stats = active.championStats || {};
  const scores = me?.scores || active.scores || {};
  const gameTimeSeconds = Math.max(0, numberOrZero(game.gameTime));
  const cs = Math.max(0, numberOrZero(scores.creepScore));
  const items = Array.isArray(me?.items) ? me.items : [];
  const health = Math.max(0, numberOrZero(stats.currentHealth));
  const maxHealth = Math.max(0, numberOrZero(stats.maxHealth));

  return {
    connected: true,
    capturedAt,
    gameMode: String(game.gameMode || 'Unknown'),
    mapName: String(game.mapName || 'Unknown map'),
    gameTimeSeconds,
    gameTime: formatGameTime(gameTimeSeconds),
    summoner: String(active.riotId || active.summonerName || me?.summonerName || 'Player'),
    champion: String(me?.championName || active.championName || 'Unknown champion'),
    position: String(me?.position || 'Unknown'),
    level: Math.max(0, numberOrZero(active.level ?? me?.level)),
    gold: Math.max(0, Math.round(numberOrZero(active.currentGold))),
    health: Math.round(health),
    maxHealth: Math.round(maxHealth),
    healthPercent: maxHealth > 0 ? Math.min(100, Math.round((health / maxHealth) * 100)) : 0,
    kills: Math.max(0, numberOrZero(scores.kills)),
    deaths: Math.max(0, numberOrZero(scores.deaths)),
    assists: Math.max(0, numberOrZero(scores.assists)),
    cs,
    visionScore: Math.max(0, Math.round(numberOrZero(scores.wardScore))),
    csPerMinute: gameTimeSeconds > 0
      ? Number((cs / (gameTimeSeconds / 60)).toFixed(1))
      : 0,
    items: items
      .filter((item) => item && item.displayName && numberOrZero(item.itemID) > 0)
      .map((item) => ({
        name: String(item.displayName).slice(0, 60),
        count: Math.max(1, numberOrZero(item.count))
      }))
      .slice(0, 8)
  };
}

// Reports which fields the app relies on exist in a raw League response.
// Contains no player data, only yes/no flags, so it is safe to copy and share.
function inspectRaw(data) {
  const players = Array.isArray(data?.allPlayers) ? data.allPlayers : [];
  const me = findActivePlayer(data?.activePlayer, players);
  const scores = me?.scores && typeof me.scores === 'object' ? me.scores : null;
  const has = (key) => Boolean(scores) && Object.prototype.hasOwnProperty.call(scores, key);
  const events = data?.events?.Events;
  return {
    playerFound: Boolean(me),
    hasCreepScore: has('creepScore'),
    hasWardScore: has('wardScore'),
    hasEvents: Array.isArray(events),
    eventCount: Array.isArray(events) ? events.length : 0
  };
}

module.exports = {
  inspectRaw,
  findActivePlayer,
  formatGameTime,
  normalizeGameData
};
