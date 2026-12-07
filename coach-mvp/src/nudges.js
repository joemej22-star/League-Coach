'use strict';

// Plain fixed-threshold reminders about the player's OWN stats. No AI, no enemy
// information, no tactical calls: these only restate numbers the player can
// already see on their own screen.
const HIGH_GOLD_NUDGE = 2000;
const CS_CHECK_AFTER_SECONDS = 10 * 60;
const LOW_CS_PER_MINUTE = 5;
const DEATH_WINDOW_SECONDS = 4 * 60;
const DEATH_WINDOW_COUNT = 3;
const LANING_POSITIONS = new Set(['TOP', 'MIDDLE', 'BOTTOM']);

function getNudges(state, samples = []) {
  if (!state) return [];
  const nudges = [];

  if (Number(state.gold) >= HIGH_GOLD_NUDGE) {
    nudges.push(`You are holding ${Math.round(state.gold).toLocaleString('en-US')} unspent gold.`);
  }

  if (
    LANING_POSITIONS.has(String(state.position).toUpperCase())
    && Number(state.gameTimeSeconds) >= CS_CHECK_AFTER_SECONDS
    && Number(state.csPerMinute) < LOW_CS_PER_MINUTE
  ) {
    nudges.push(`Your CS pace is ${state.csPerMinute}/min.`);
  }

  // Deaths in the last 4 game minutes, from our own recorded snapshots.
  const windowStart = Number(state.gameTimeSeconds) - DEATH_WINDOW_SECONDS;
  const earliest = (Array.isArray(samples) ? samples : [])
    .find((sample) => Number(sample.gameTimeSeconds) >= windowStart);
  if (earliest) {
    const recentDeaths = Number(state.deaths) - Number(earliest.deaths);
    if (recentDeaths >= DEATH_WINDOW_COUNT) {
      nudges.push(`You have died ${recentDeaths} times in the last 4 minutes.`);
    }
  }

  return nudges;
}

module.exports = {
  CS_CHECK_AFTER_SECONDS,
  HIGH_GOLD_NUDGE,
  LOW_CS_PER_MINUTE,
  getNudges
};
