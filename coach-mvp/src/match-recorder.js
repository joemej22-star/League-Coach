'use strict';

const SAMPLE_INTERVAL_SECONDS = 30;
const MAX_SAMPLES = 150;
const HISTORY_LIMITS = [10, 25, 50];
const DEFAULT_HISTORY_LIMIT = 10;
const MAX_SAVED_MATCHES = 50; // hard cap on load, whatever the setting says

function normalizeHistoryLimit(value) {
  const number = Number(value);
  return HISTORY_LIMITS.includes(number) ? number : DEFAULT_HISTORY_LIMIT;
}
const HIGH_GOLD = 1500;

function makeId(now = Date.now()) {
  return `${now}-${Math.random().toString(36).slice(2, 8)}`;
}

function toFinite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function makeSample(state) {
  return {
    capturedAt: toFinite(state.capturedAt, Date.now()),
    gameTimeSeconds: toFinite(state.gameTimeSeconds),
    gameTime: String(state.gameTime || '0:00'),
    level: toFinite(state.level),
    gold: toFinite(state.gold),
    kills: toFinite(state.kills),
    deaths: toFinite(state.deaths),
    assists: toFinite(state.assists),
    cs: toFinite(state.cs),
    visionScore: toFinite(state.visionScore),
    csPerMinute: toFinite(state.csPerMinute),
    healthPercent: toFinite(state.healthPercent),
    items: Array.isArray(state.items)
      ? state.items.slice(0, 8).map((item) => ({
          name: String(item?.name || '').slice(0, 60),
          count: Math.max(0, toFinite(item?.count, 1))
        })).filter((item) => item.name)
      : []
  };
}

const MAX_FOCUS_LENGTH = 120;
const FOCUS_RATINGS = ['yes', 'partly', 'no'];

// The player's own rating of whether they followed their focus. Anything else is unrated.
function cleanFocusRating(value) {
  return FOCUS_RATINGS.includes(value) ? value : '';
}

function cleanFocus(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, MAX_FOCUS_LENGTH);
}

function createMatch(state, startedAt = Date.now(), focus = '') {
  return {
    id: makeId(startedAt),
    startedAt,
    endedAt: null,
    status: 'recording',
    endReason: null,
    result: null,
    focus: cleanFocus(focus),
    champion: String(state.champion || 'Unknown champion'),
    position: String(state.position || 'Unknown'),
    gameMode: String(state.gameMode || 'Unknown'),
    mapName: String(state.mapName || 'Unknown map'),
    lastSeenAt: startedAt,
    lastGameTimeSeconds: toFinite(state.gameTimeSeconds),
    samples: []
  };
}

function shouldRecordSample(match, state, intervalSeconds = SAMPLE_INTERVAL_SECONDS) {
  if (!match || !Array.isArray(match.samples) || match.samples.length === 0) return true;
  const last = match.samples[match.samples.length - 1];
  const currentTime = toFinite(state.gameTimeSeconds);
  return currentTime >= toFinite(last.gameTimeSeconds) + intervalSeconds
    || currentTime < toFinite(last.gameTimeSeconds);
}

function recordSample(match, state, force = false) {
  if (!match || !Array.isArray(match.samples)) throw new Error('Invalid match record.');
  if (!force && !shouldRecordSample(match, state)) return false;

  const sample = makeSample(state);
  const last = match.samples[match.samples.length - 1];
  if (last && sample.gameTimeSeconds === last.gameTimeSeconds) {
    match.samples[match.samples.length - 1] = sample;
  } else {
    match.samples.push(sample);
  }
  if (match.samples.length > MAX_SAMPLES) {
    match.samples.splice(0, match.samples.length - MAX_SAMPLES);
  }
  match.lastSeenAt = sample.capturedAt;
  match.lastGameTimeSeconds = sample.gameTimeSeconds;
  return true;
}

function finishMatch(match, endedAt = Date.now(), reason = 'connection_lost', result = null) {
  if (!match) return null;
  return {
    ...match,
    result: result || match.result || null,
    endedAt,
    status: 'completed',
    endReason: String(reason || 'connection_lost')
  };
}

function compactSample(sample) {
  return {
    time: sample.gameTime,
    level: sample.level,
    gold: sample.gold,
    kda: `${sample.kills}/${sample.deaths}/${sample.assists}`,
    cs: sample.cs,
    csPerMinute: sample.csPerMinute,
    vision: typeof sample.visionScore === 'number' ? sample.visionScore : null,
    healthPercent: sample.healthPercent,
    items: sample.items.map((item) => item.count > 1 ? `${item.name} x${item.count}` : item.name)
  };
}


function getGameEndResult(data) {
  const events = data?.events?.Events || data?.Events || [];
  if (!Array.isArray(events)) return null;
  const end = events.find((event) => String(event?.EventName || '').toLowerCase() === 'gameend');
  const result = String(end?.Result || '').toLowerCase();
  if (result === 'win') return 'Win';
  if (result === 'lose' || result === 'loss') return 'Loss';
  return null;
}

// Value of a stat at the first sample at or after `minutes`. Returns null when
// the recording never reached that time, so we never invent a benchmark.
function statAt(samples, minutes, key) {
  const target = minutes * 60;
  const sample = samples.find((entry) => toFinite(entry.gameTimeSeconds) >= target);
  return sample ? toFinite(sample[key]) : null;
}

// Deaths are only visible as a rise in the death counter between two samples,
// so each one is reported as the sample time at which it was first seen.
function findDeathTimes(samples) {
  const times = [];
  for (let i = 1; i < samples.length; i += 1) {
    const added = toFinite(samples[i].deaths) - toFinite(samples[i - 1].deaths);
    for (let n = 0; n < added; n += 1) times.push(samples[i].gameTime);
  }
  return times;
}

function summarizeMatch(match) {
  if (!match || !Array.isArray(match.samples) || match.samples.length === 0) return null;
  const first = match.samples[0];
  const last = match.samples[match.samples.length - 1];
  const highestCsPerMinute = Math.max(...match.samples.map((sample) => toFinite(sample.csPerMinute)));
  const deathsAdded = Math.max(0, toFinite(last.deaths) - toFinite(first.deaths));
  const csGained = Math.max(0, toFinite(last.cs) - toFinite(first.cs));
  const goldChange = toFinite(last.gold) - toFinite(first.gold);
  const peakSample = match.samples.reduce(
    (best, sample) => (toFinite(sample.gold) > toFinite(best.gold) ? sample : best),
    match.samples[0]
  );
  const peakGold = { gold: toFinite(peakSample.gold), time: peakSample.gameTime };
  const averageCsPerMinute = match.samples.reduce((total, sample) => total + toFinite(sample.csPerMinute), 0)
    / match.samples.length;

  return {
    id: match.id,
    champion: match.champion,
    position: match.position,
    gameMode: match.gameMode,
    mapName: match.mapName,
    startedAt: match.startedAt,
    endedAt: match.endedAt,
    endReason: match.endReason || null,
    result: match.result || null,
    focus: cleanFocus(match.focus),
    focusFollowed: cleanFocus(match.focus) ? cleanFocusRating(match.focusFollowed) : '',
    duration: last.gameTime,
    sampleCount: match.samples.length,
    first: compactSample(first),
    last: compactSample(last),
    csGained,
    deathsAdded,
    goldChange,
    averageCsPerMinute: Number(averageCsPerMinute.toFixed(1)),
    highestCsPerMinute: Number(highestCsPerMinute.toFixed(1)),
    visionScore: typeof last.visionScore === 'number' ? last.visionScore : null,
    visionPerMinute: typeof last.visionScore === 'number' && toFinite(last.gameTimeSeconds) > 0
      ? Number((last.visionScore / (toFinite(last.gameTimeSeconds) / 60)).toFixed(2))
      : null,
    peakUnspentGold: peakGold.gold,
    peakUnspentGoldTime: peakGold.time,
    highGoldSnapshots: match.samples.filter((sample) => toFinite(sample.gold) >= HIGH_GOLD).length,
    csAt10: statAt(match.samples, 10, 'cs'),
    csAt15: statAt(match.samples, 15, 'cs'),
    deathTimes: findDeathTimes(match.samples),
    samples: match.samples.map(compactSample)
  };
}

// Short per-match line used only to give the review a little context about
// earlier games. Partial captures are skipped so they cannot skew comparisons.
function comparisonLine(match) {
  if (!match || match.endReason === 'connection_lost_unconfirmed') return null;
  const summary = summarizeMatch(match);
  if (!summary) return null;
  return {
    champion: summary.champion,
    position: summary.position,
    result: summary.result,
    duration: summary.duration,
    kda: summary.last.kda,
    cs: summary.last.cs,
    csAt10: summary.csAt10,
    csAt15: summary.csAt15,
    visionPerMinute: summary.visionPerMinute,
    deathsAdded: summary.deathsAdded,
    focus: summary.focus,
    focusFollowed: summary.focusFollowed
  };
}

function recentMatchLines(history, limit = 5) {
  return (Array.isArray(history) ? history : []).map(comparisonLine).filter(Boolean).slice(0, limit);
}

function previousMatchLines(history, matchId, limit = 3) {
  const list = Array.isArray(history) ? history : [];
  const index = list.findIndex((entry) => entry?.id === matchId);
  if (index < 0) return [];
  return list.slice(index + 1).map(comparisonLine).filter(Boolean).slice(0, limit);
}

function shortText(value, max) {
  return String(value ?? '').slice(0, max);
}

// Rebuilds a match from untrusted backup data, keeping only known fields with
// known shapes. Returns null if it is not a usable match.
function sanitizeImportedMatch(value) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.id !== 'string' || value.id.length === 0 || value.id.length > 80) return null;
  if (!Array.isArray(value.samples) || value.samples.length === 0) return null;

  const samples = value.samples
    .filter((sample) => sample && typeof sample === 'object')
    .slice(-MAX_SAMPLES)
    .map(makeSample);
  if (samples.length === 0) return null;

  const last = samples[samples.length - 1];
  const result = value.result === 'Win' || value.result === 'Loss' ? value.result : null;
  const focus = cleanFocus(value.focus);
  return {
    id: value.id,
    startedAt: toFinite(value.startedAt),
    endedAt: toFinite(value.endedAt) || null,
    status: 'completed',
    endReason: shortText(value.endReason || 'imported', 40),
    result,
    focus,
    focusFollowed: focus ? cleanFocusRating(value.focusFollowed) : '',
    champion: shortText(value.champion || 'Unknown champion', 60),
    position: shortText(value.position || 'Unknown', 20),
    gameMode: shortText(value.gameMode || 'Unknown', 30),
    mapName: shortText(value.mapName || 'Unknown map', 60),
    lastSeenAt: toFinite(value.lastSeenAt),
    lastGameTimeSeconds: last.gameTimeSeconds,
    notes: shortText(value.notes, 900),
    review: shortText(value.review, 6000),
    samples
  };
}

// Adds backup matches we do not already have (matched by id), newest first.
function mergeImportedMatches(existing, imported, limit = MAX_SAVED_MATCHES) {
  const current = Array.isArray(existing) ? existing : [];
  const known = new Set(current.map((match) => match.id));
  const added = [];
  for (const item of Array.isArray(imported) ? imported : []) {
    const clean = sanitizeImportedMatch(item);
    if (!clean || known.has(clean.id)) continue;
    known.add(clean.id);
    added.push(clean);
  }
  const merged = [...current, ...added]
    .sort((a, b) => toFinite(b.endedAt || b.startedAt) - toFinite(a.endedAt || a.startedAt))
    .slice(0, limit);
  const kept = new Set(merged.map((match) => match.id));
  return {
    history: merged,
    added: added.filter((match) => kept.has(match.id)).length,
    skipped: (Array.isArray(imported) ? imported.length : 0) - added.filter((match) => kept.has(match.id)).length
  };
}

function isGameEndEvent(data) {
  const events = data?.events?.Events || data?.Events || [];
  return Array.isArray(events) && events.some((event) => String(event?.EventName || '').toLowerCase() === 'gameend');
}

function shouldFinalizeDisconnectedMatch(match, now = Date.now(), graceMs = 60000) {
  if (!match) return false;
  const lastSeenAt = toFinite(match.lastSeenAt, 0);
  return lastSeenAt > 0 && now - lastSeenAt >= graceMs;
}

function isNewMatch(activeMatch, state) {
  if (!activeMatch) return true;
  const previousTime = toFinite(activeMatch.lastGameTimeSeconds);
  const currentTime = toFinite(state.gameTimeSeconds);
  return currentTime + 20 < previousTime;
}

module.exports = {
  mergeImportedMatches,
  sanitizeImportedMatch,
  DEFAULT_HISTORY_LIMIT,
  HISTORY_LIMITS,
  normalizeHistoryLimit,
  MAX_FOCUS_LENGTH,
  cleanFocus,
  cleanFocusRating,
  MAX_SAVED_MATCHES,
  MAX_SAMPLES,
  SAMPLE_INTERVAL_SECONDS,
  createMatch,
  finishMatch,
  findDeathTimes,
  getGameEndResult,
  isGameEndEvent,
  isNewMatch,
  previousMatchLines,
  recentMatchLines,
  recordSample,
  shouldFinalizeDisconnectedMatch,
  shouldRecordSample,
  summarizeMatch
};
