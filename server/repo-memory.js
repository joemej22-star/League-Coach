'use strict';

const { matchTime } = require('./sync-merge');
const { normalizeSettings } = require('./settings');

// Same interface as repo-mongo.js. Used by the tests.
function createMemoryRepo() {
  const matches = new Map();
  let settings = null;
  return {
    async list(limit = 200) {
      return [...matches.values()]
        .sort((a, b) => matchTime(b) - matchTime(a))
        .slice(0, limit)
        .map((match) => JSON.parse(JSON.stringify(match)));
    },
    async upsertMany(items) {
      for (const item of items) matches.set(item.id, JSON.parse(JSON.stringify(item)));
    },
    async remove(id) {
      return matches.delete(id);
    },
    async removeMany(ids) {
      for (const id of ids) matches.delete(id);
    },
    async getSettings() {
      return settings;
    },
    async setSettings(value) {
      settings = normalizeSettings(value);
    }
  };
}

module.exports = { createMemoryRepo };
