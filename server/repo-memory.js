'use strict';

const { matchTime } = require('./sync-merge');
const { normalizeSettings } = require('./settings');

// Same interface as repo-mongo.js. Used by the tests.
function createMemoryRepo() {
  const matches = new Map();
  let settings = null;
  const deleted = new Set();
  let lastSyncAt = null;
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
      const existed = matches.delete(id);
      if (existed) deleted.add(id);
      return existed;
    },
    async listDeleted() {
      return [...deleted];
    },
    async removeMany(ids) {
      for (const id of ids) matches.delete(id);
    },
    async getLastSync() {
      return lastSyncAt;
    },
    async setLastSync(at) {
      lastSyncAt = at;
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
