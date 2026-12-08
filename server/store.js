'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { normalizeModel, normalizeReviewLanguage, normalizeReviewStyle } = require('../coach-mvp/src/groq-client');
const { sanitizeImportedMatch } = require('../coach-mvp/src/match-recorder');

function normalizeSettings(value) {
  const input = value && typeof value === 'object' ? value : {};
  return {
    style: normalizeReviewStyle(input.style),
    model: normalizeModel(input.model),
    language: normalizeReviewLanguage(input.language)
  };
}

// One JSON file on the persistent disk. Writes are queued and atomic.
function createStore(dataDir) {
  const file = path.join(dataDir, 'coach-data.json');
  const store = {
    file,
    history: [],
    settings: normalizeSettings(),
    queue: Promise.resolve(),

    async load() {
      await fs.mkdir(dataDir, { recursive: true });
      try {
        const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
        store.history = (Array.isArray(parsed.history) ? parsed.history : [])
          .map(sanitizeImportedMatch)
          .filter(Boolean);
        store.settings = normalizeSettings(parsed.settings);
      } catch (error) {
        // Missing file is normal on first start. Anything else is set aside, never overwritten.
        if (error?.code !== 'ENOENT') await fs.rename(file, `${file}.corrupt`).catch(() => {});
        store.history = [];
        store.settings = normalizeSettings();
      }
    },

    save() {
      const snapshot = JSON.stringify({ history: store.history, settings: store.settings });
      const operation = store.queue.catch(() => {}).then(async () => {
        const temporary = `${file}.tmp`;
        await fs.writeFile(temporary, snapshot, { mode: 0o600 });
        await fs.rename(temporary, file);
      });
      store.queue = operation;
      return operation;
    }
  };
  return store;
}

module.exports = { createStore, normalizeSettings };
