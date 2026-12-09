
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {
  normalizeModel,
  normalizeReviewLanguage,
  normalizeReviewStyle
} = require('../coach-mvp/src/groq-client');

const {
  sanitizeImportedMatch
} = require('../coach-mvp/src/match-recorder');

function normalizeSettings(value) {
  const input = value && typeof value === 'object' ? value : {};

  return {
    style: normalizeReviewStyle(input.style),
    model: normalizeModel(input.model),
    language: normalizeReviewLanguage(input.language)
  };
}

function createStore(dataDir) {
  const directory = path.resolve(
    dataDir || process.env.DATA_DIR || path.join(process.cwd(), 'data')
  );

  const file = path.join(directory, 'coach-data.json');

  const store = {
    file,
    history: [],
    settings: normalizeSettings(),
    queue: Promise.resolve(),

    async load() {
      await fs.mkdir(directory, { recursive: true });

      try {
        const parsed = JSON.parse(
          await fs.readFile(file, 'utf8')
        );

        store.history = (
          Array.isArray(parsed.history) ? parsed.history : []
        )
          .map(sanitizeImportedMatch)
          .filter(Boolean);

        store.settings = normalizeSettings(parsed.settings);
      } catch (error) {
        if (error?.code === 'ENOENT') {
          store.history = [];
          store.settings = normalizeSettings();
          return;
        }

        // Preserve corrupted data rather than silently overwriting it.
        const backup = `${file}.corrupt`;

        await fs.rename(file, backup).catch((renameError) => {
          console.error('Could not preserve corrupted data:', renameError.message);
        });

        console.error('Could not load coach data:', error.message);

        store.history = [];
        store.settings = normalizeSettings();
      }
    },

    save() {
      const snapshot = JSON.stringify({
        history: store.history,
        settings: store.settings
      });

      const operation = store.queue.catch(() => {}).then(async () => {
        await fs.mkdir(directory, { recursive: true });

        const temporary = `${file}.tmp`;

        try {
          await fs.writeFile(temporary, snapshot, {
            encoding: 'utf8',
            mode: 0o600
          });

          await fs.rename(temporary, file);
        } catch (error) {
          await fs.unlink(temporary).catch(() => {});
          throw error;
        }
      });

      store.queue = operation;
      return operation;
    }
  };

  return store;
}

module.exports = {
  createStore,
  normalizeSettings
};
