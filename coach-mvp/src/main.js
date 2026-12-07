'use strict';

const { app, BrowserWindow, ipcMain, safeStorage, globalShortcut } = require('electron');
const https = require('node:https');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { isValidGroqApiKey, requestGroqReview } = require('./groq-client');
const { normalizeGameData } = require('./game-data');
const {
  MAX_SAVED_MATCHES,
  createMatch,
  finishMatch,
  getGameEndResult,
  isGameEndEvent,
  isNewMatch,
  previousMatchLines,
  recordSample,
  shouldFinalizeDisconnectedMatch,
  shouldRecordSample,
  summarizeMatch
} = require('./match-recorder');

const GAME_HOST = '127.0.0.1';
const GAME_PORT = 2999;
const GAME_PATH = '/liveclientdata/allgamedata';
const GAME_REQUEST_TIMEOUT_MS = 1800;
const MAX_GAME_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_REVIEW_NOTES = 900;
const MATCH_END_GRACE_MS = 60000;
const ANALYSIS_COOLDOWN_MS = 5000;

let mainWindow;
let keyFile;
let matchFile;
let matchStore = { history: [], active: null };
let lastGameSuccessAt = 0;
let lastGameState = null;
let endedMatchGameTime = null;
let analysisInProgress = false;
let lastAnalysisAt = 0;
let saveQueue = Promise.resolve();

function requestLocalGameData() {
  return new Promise((resolve, reject) => {
    // Riot's local game client uses a self-signed certificate. This exception is
    // limited to the fixed loopback host and endpoint below.
    const req = https.get({
      hostname: GAME_HOST,
      port: GAME_PORT,
      path: GAME_PATH,
      method: 'GET',
      rejectUnauthorized: false,
      timeout: GAME_REQUEST_TIMEOUT_MS,
      headers: { Accept: 'application/json' }
    }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        reject(new Error(`League game data unavailable (HTTP ${res.statusCode}).`));
        return;
      }

      let raw = '';
      let receivedBytes = 0;
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        receivedBytes += Buffer.byteLength(chunk, 'utf8');
        if (receivedBytes > MAX_GAME_RESPONSE_BYTES) {
          req.destroy(new Error('League returned an unexpectedly large response.'));
          return;
        }
        raw += chunk;
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch {
          reject(new Error('League returned unreadable game data.'));
        }
      });
    });

    req.on('timeout', () => req.destroy(new Error('League game-data request timed out.')));
    req.on('error', (error) => {
      if (error.message.includes('unexpectedly large')) reject(error);
      else if (error.message.includes('timed out')) reject(new Error('League is taking too long to respond.'));
      else reject(new Error('Waiting for League. Enter a live match to connect.'));
    });
  });
}

async function getCurrentGameState() {
  const raw = await requestLocalGameData();
  return { raw, state: normalizeGameData(raw) };
}

async function loadMatchStore() {
  try {
    const parsed = JSON.parse(await fs.readFile(matchFile, 'utf8'));
    const history = Array.isArray(parsed.history)
      ? parsed.history.filter((match) => match && typeof match.id === 'string' && Array.isArray(match.samples))
        .slice(0, MAX_SAVED_MATCHES)
      : [];
    const active = parsed.active && typeof parsed.active.id === 'string' && Array.isArray(parsed.active.samples)
      ? parsed.active
      : null;

    // A saved active session may have been left behind by an app crash or restart.
    // Restart the disconnect grace clock instead of instantly calling it completed.
    if (active) {
      active.lastSeenAt = Date.now();
      active.recoveredAfterRestart = true;
    }
    matchStore = { history, active };
  } catch {
    matchStore = { history: [], active: null };
  }
}

function saveMatchStore() {
  const temporaryFile = `${matchFile}.tmp`;
  const snapshot = JSON.stringify(matchStore);
  const operation = saveQueue.catch(() => {}).then(async () => {
    await fs.writeFile(temporaryFile, snapshot, { mode: 0o600 });
    await fs.rename(temporaryFile, matchFile);
  });
  saveQueue = operation;
  return operation;
}

async function finishActiveMatch(reason, result = null) {
  if (!matchStore.active) return false;
  const completed = finishMatch(matchStore.active, Date.now(), reason, result);
  if (completed.samples.length) {
    matchStore.history.unshift(completed);
    matchStore.history = matchStore.history.slice(0, MAX_SAVED_MATCHES);
  }
  matchStore.active = null;
  await saveMatchStore();
  return true;
}

async function updateMatchRecorder(raw, state, previousState) {
  const now = Date.now();
  if (matchStore.active && isNewMatch(matchStore.active, state)) {
    if (previousState) {
      recordSample(matchStore.active, previousState, true);
      await saveMatchStore();
    }
    await finishActiveMatch('new_match_detected');
  }

  if (!matchStore.active) {
    matchStore.active = createMatch(state, now);
  }

  const active = matchStore.active;
  active.lastSeenAt = now;
  active.lastGameTimeSeconds = state.gameTimeSeconds;
  delete active.recoveredAfterRestart;
  const sampleAdded = shouldRecordSample(active, state);
  if (sampleAdded) recordSample(active, state, true);

  if (isGameEndEvent(raw)) {
    recordSample(active, state, true);
    await finishActiveMatch('game_end_event', getGameEndResult(raw));
    endedMatchGameTime = state.gameTimeSeconds;
    lastGameSuccessAt = 0;
    return true;
  }

  if (sampleAdded || active.samples.length === 1) await saveMatchStore();
  return false;
}

async function pollGame() {
  try {
    const { raw, state } = await getCurrentGameState();
    if (endedMatchGameTime !== null) {
      if (state.gameTimeSeconds + 20 >= endedMatchGameTime) {
        return { connected: false, state: null, review: getLatestReview(), message: 'MATCH ENDED · REVIEW READY' };
      }
      endedMatchGameTime = null;
    }
    lastGameSuccessAt = Date.now();
    const ended = await updateMatchRecorder(raw, state, lastGameState);
    lastGameState = ended ? null : state;
    return {
      connected: !ended,
      state: ended ? null : state,
      review: getLatestReview(),
      pendingReview: false,
      message: ended ? 'MATCH ENDED · REVIEW READY' : 'LIVE PLAYER STATS'
    };
  } catch (error) {
    if (shouldFinalizeDisconnectedMatch(matchStore.active, Date.now(), MATCH_END_GRACE_MS)) {
      if (lastGameState) {
        recordSample(matchStore.active, lastGameState, true);
        await saveMatchStore();
      }
      await finishActiveMatch('connection_lost_unconfirmed');
      lastGameState = null;
    }
    return {
      connected: false,
      state: null,
      review: getLatestReview(),
      pendingReview: Boolean(matchStore.active),
      message: matchStore.active
        ? 'CONNECTION LOST · WAITING TO CONFIRM'
        : (matchStore.history.length ? 'WAITING FOR LEAGUE' : (error.message || 'Waiting for League'))
    };
  }
}

function getMatchDetails(match) {
  const summary = summarizeMatch(match);
  if (!summary) return null;
  return {
    ...summary,
    notes: String(match.notes || ''),
    review: String(match.review || '')
  };
}

function getMatchHistory() {
  return matchStore.history.map(getMatchDetails).filter(Boolean);
}


function getLatestReview() {
  return getMatchDetails(matchStore.history[0]);
}

async function saveMatchNotes(matchId, notes) {
  const match = matchStore.history.find((entry) => entry.id === String(matchId || ''));
  if (!match) throw new Error('That saved match could not be found.');
  match.notes = String(notes || '').slice(0, MAX_REVIEW_NOTES);
  await saveMatchStore();
  return { match: getMatchDetails(match) };
}

async function readSavedKey() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    const encrypted = await fs.readFile(keyFile);
    return safeStorage.decryptString(encrypted);
  } catch {
    return null;
  }
}

async function saveKey(key) {
  const cleaned = String(key || '').trim();
  if (!isValidGroqApiKey(cleaned)) {
    throw new Error('Enter a valid-looking Groq API key beginning with gsk_.');
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Secure key storage is unavailable on this system.');
  }

  const encrypted = safeStorage.encryptString(cleaned);
  const temporaryFile = `${keyFile}.tmp`;
  await fs.writeFile(temporaryFile, encrypted, { mode: 0o600 });
  await fs.rename(temporaryFile, keyFile);
  return true;
}

async function removeKey() {
  await fs.rm(keyFile, { force: true });
  return true;
}

async function analyzeLastMatch(matchId, notes) {
  const now = Date.now();
  if (analysisInProgress) throw new Error('A review is already running.');
  if (now - lastAnalysisAt < ANALYSIS_COOLDOWN_MS) throw new Error('Please wait a moment before requesting another review.');
  if (matchStore.active || (lastGameSuccessAt && now - lastGameSuccessAt < MATCH_END_GRACE_MS)) {
    throw new Error('Wait until League has left the live match before requesting a review.');
  }

  const match = matchStore.history.find((entry) => entry.id === String(matchId || ''));
  const summary = summarizeMatch(match);
  if (!summary) throw new Error('No completed match is saved yet. Play a match first.');

  const cleanedNotes = String(notes || '').trim().slice(0, MAX_REVIEW_NOTES);
  const apiKey = await readSavedKey();
  if (!apiKey) throw new Error('Add your Groq API key first.');

  analysisInProgress = true;
  lastAnalysisAt = now;
  try {
    const review = await requestGroqReview(apiKey, summary, cleanedNotes, {
      previous: previousMatchLines(matchStore.history, match.id)
    });
    match.notes = cleanedNotes;
    match.review = review;
    await saveMatchStore();
    return { review, match: getMatchDetails(match) };
  } finally {
    analysisInProgress = false;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 420,
    height: 760,
    minWidth: 360,
    minHeight: 600,
    resizable: true,
    frame: false,
    alwaysOnTop: true,
    backgroundColor: '#111318',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const appPageUrl = pathToFileURL(path.join(__dirname, 'index.html')).href;
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== appPageUrl) event.preventDefault();
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

function ipcResult(task) {
  return Promise.resolve()
    .then(task)
    .then((value) => ({ ok: true, ...value }))
    .catch((error) => ({ ok: false, error: error.message || 'Unexpected app error.' }));
}

app.whenReady().then(async () => {
  keyFile = path.join(app.getPath('userData'), 'groq-key.enc');
  matchFile = path.join(app.getPath('userData'), 'match-history.json');
  await loadMatchStore();
  createWindow();

  globalShortcut.register('Alt+Shift+C', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) mainWindow.hide();
    else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
});

ipcMain.handle('game:get-state', () => ipcResult(pollGame));
ipcMain.handle('match:get-history', () => ipcResult(async () => ({ history: getMatchHistory() })));
ipcMain.handle('match:save-notes', (_event, payload) => ipcResult(async () => saveMatchNotes(payload?.matchId, payload?.notes)));
ipcMain.handle('match:delete', () => ipcResult(async () => {
  matchStore.history = [];
  await saveMatchStore();
  return {};
}));
ipcMain.handle('key:status', () => ipcResult(async () => ({ saved: Boolean(await readSavedKey()) })));
ipcMain.handle('key:save', (_event, key) => ipcResult(async () => {
  await saveKey(key);
  return {};
}));
ipcMain.handle('key:remove', () => ipcResult(async () => {
  await removeKey();
  return {};
}));
ipcMain.handle('coach:analyze', (_event, payload) => ipcResult(async () => analyzeLastMatch(payload?.matchId, payload?.notes)));
ipcMain.handle('window:minimize', () => mainWindow?.minimize());
ipcMain.handle('window:close', () => mainWindow?.hide());

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
