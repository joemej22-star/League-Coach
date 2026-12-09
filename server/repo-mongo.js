'use strict';

const { MongoClient } = require('mongodb');
const { matchTime } = require('./sync-merge');

// MongoDB storage. One document per match ({_id: match id, endedAt, match}),
// plus a single settings document.
async function createMongoRepo(uri, dbName = 'league_coach') {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  const db = client.db(dbName);
  const matches = db.collection('matches');
  const settings = db.collection('settings');
  const deleted = db.collection('deleted');
  await matches.createIndex({ endedAt: -1 });

  return {
    async list(limit = 200) {
      const docs = await matches.find({}).sort({ endedAt: -1 }).limit(limit).toArray();
      return docs.map((doc) => doc.match);
    },
    async upsertMany(items) {
      if (items.length === 0) return;
      await matches.bulkWrite(items.map((match) => ({
        replaceOne: {
          filter: { _id: match.id },
          replacement: { endedAt: matchTime(match), match },
          upsert: true
        }
      })));
    },
    // Deleted ids are remembered so the next desktop sync does not bring the match back.
    async remove(id) {
      const result = await matches.deleteOne({ _id: id });
      if (result.deletedCount > 0) await deleted.replaceOne({ _id: id }, { at: Date.now() }, { upsert: true });
      return result.deletedCount > 0;
    },
    async listDeleted() {
      return (await deleted.find({}).toArray()).map((doc) => doc._id);
    },
    async removeMany(ids) {
      if (ids.length > 0) await matches.deleteMany({ _id: { $in: ids } });
    },
    async getLastSync() {
      const doc = await settings.findOne({ _id: 'lastSync' });
      return doc ? doc.at : null;
    },
    async setLastSync(at) {
      await settings.replaceOne({ _id: 'lastSync' }, { at }, { upsert: true });
    },
    async getSettings() {
      const doc = await settings.findOne({ _id: 'settings' });
      return doc ? doc.value : null;
    },
    async setSettings(value) {
      await settings.replaceOne({ _id: 'settings' }, { value }, { upsert: true });
    },
    close: () => client.close()
  };
}

module.exports = { createMongoRepo };
