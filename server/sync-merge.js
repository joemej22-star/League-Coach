'use strict';

const { sanitizeImportedMatch } = require('../coach-mvp/src/match-recorder');

const SERVER_MAX_MATCHES = 200;

function time(match) {
  const value = Number(match.endedAt || match.startedAt);
  return Number.isFinite(value) ? value : 0;
}

// Merges matches uploaded by the desktop app. Unknown ids are added. For ids the
// server already has, only fields that are still empty are filled in, so a review
// or rating written on the server is never overwritten by an older desktop copy.
function mergeSyncedMatches(existing, incoming, limit = SERVER_MAX_MATCHES) {
  const history = (Array.isArray(existing) ? existing : []).map((match) => ({ ...match }));
  const byId = new Map(history.map((match) => [match.id, match]));
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const item of Array.isArray(incoming) ? incoming : []) {
    const clean = sanitizeImportedMatch(item);
    if (!clean) {
      skipped += 1;
      continue;
    }
    const current = byId.get(clean.id);
    if (!current) {
      history.push(clean);
      byId.set(clean.id, clean);
      added += 1;
      continue;
    }
    let changed = false;
    for (const key of ['notes', 'review', 'focusFollowed', 'result']) {
      if (!current[key] && clean[key]) {
        current[key] = clean[key];
        changed = true;
      }
    }
    if (changed) updated += 1;
    else skipped += 1;
  }

  history.sort((a, b) => time(b) - time(a));
  return { history: history.slice(0, limit), added, updated, skipped };
}

module.exports = { SERVER_MAX_MATCHES, matchTime: time, mergeSyncedMatches };
