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

const DEFAULT_NUDGE_SETTINGS = { gold: true, goldAt: HIGH_GOLD_NUDGE, cs: true, deaths: true };

function normalizeNudgeSettings(value) {
  const input = value && typeof value === 'object' ? value : {};
  const goldAt = Math.round(Number(input.goldAt));
  return {
    gold: input.gold !== false,
    goldAt: Number.isFinite(goldAt) ? Math.min(6000, Math.max(500, goldAt)) : DEFAULT_NUDGE_SETTINGS.goldAt,
    cs: input.cs !== false,
    deaths: input.deaths !== false
  };
}

function getNudges(state, samples = [], settings = DEFAULT_NUDGE_SETTINGS) {
  if (!state) return [];
  const options = normalizeNudgeSettings(settings);
  const nudges = [];

  if (options.gold && Number(state.gold) >= options.goldAt) {
    nudges.push(`You are holding ${Math.round(state.gold).toLocaleString('en-US')} unspent gold.`);
  }

  if (
    options.cs
    && LANING_POSITIONS.has(String(state.position).toUpperCase())
    && Number(state.gameTimeSeconds) >= CS_CHECK_AFTER_SECONDS
    && Number(state.csPerMinute) < LOW_CS_PER_MINUTE
  ) {
    nudges.push(`Your CS pace is ${state.csPerMinute}/min.`);
  }

  // Deaths in the last 4 game minutes, from our own recorded snapshots.
  const windowStart = Number(state.gameTimeSeconds) - DEATH_WINDOW_SECONDS;
  const earliest = (Array.isArray(samples) ? samples : [])
    .find((sample) => Number(sample.gameTimeSeconds) >= windowStart);
  if (options.deaths && earliest) {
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
  DEFAULT_NUDGE_SETTINGS,
  getNudges,
  normalizeNudgeSettings
};
