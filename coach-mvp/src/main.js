'use strict';

const { app, BrowserWindow, dialog, ipcMain, safeStorage, screen, shell, globalShortcut } = require('electron');
const https = require('node:https');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { isValidGroqApiKey, normalizeModel, normalizeReviewLanguage, normalizeReviewStyle, requestGroqReview, requestTrendReview } = require('./groq-client');
const { inspectRaw, normalizeGameData } = require('./game-data');
const { getNudges, normalizeNudgeSettings } = require('./nudges');
const { toCsv } = require('./export-csv');
const { describeLastSync, describeSyncResult, normalizeLastSync, normalizeServerUrl } = require('./sync-config');
const { isVisibleOnAny, sanitizeWindowState } = require('./window-state');
const {
  MAX_SAVED_MATCHES,
  mergeImportedMatches,
  normalizeHistoryLimit,
  cleanFocus,
  cleanFocusRating,
  createMatch,
  finishMatch,
  getGameEndResult,
  isGameEndEvent,
  isNewMatch,
  previousMatchLines,
  recentMatchLines,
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
let syncFile;
let syncInProgress = false;
let windowFile;
let windowState = sanitizeWindowState();
let windowSaveTimer = null;
let matchFile;
function emptyStore() {
  return { history: [], active: null, focus: '', reviewStyle: 'balanced', reviewModel: normalizeModel(), reviewLanguage: 'en', autoSync: false, lastSync: null, autoReview: false, nudgeSettings: normalizeNudgeSettings(), historyLimit: normalizeHistoryLimit() };
}

let matchStore = emptyStore();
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
    matchStore = { history, active, focus: cleanFocus(parsed.focus), reviewStyle: normalizeReviewStyle(parsed.reviewStyle), reviewModel: normalizeModel(parsed.reviewModel), reviewLanguage: normalizeReviewLanguage(parsed.reviewLanguage), autoSync: parsed.autoSync === true, lastSync: normalizeLastSync(parsed.lastSync), autoReview: parsed.autoReview === true, nudgeSettings: normalizeNudgeSettings(parsed.nudgeSettings), historyLimit: normalizeHistoryLimit(parsed.historyLimit) };
  } catch (error) {
    // A missing file is normal on first launch. Anything else (e.g. a damaged
    // file) is kept as .corrupt so the next save cannot silently destroy it.
    if (error?.code !== 'ENOENT') {
      await fs.rename(matchFile, `${matchFile}.corrupt`).catch(() => {});
    }
    matchStore = emptyStore();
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
    // Lowering the limit never deletes on its own; it applies when a match is saved.
    matchStore.history = matchStore.history.slice(0, matchStore.historyLimit);
  }
  matchStore.active = null;
  await saveMatchStore();
  if (matchStore.autoSync) syncToServer().catch(() => {});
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
    matchStore.active = createMatch(state, now, matchStore.focus);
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
    if (ended && matchStore.autoReview) autoReviewLatest();
    return {
      connected: !ended,
      state: ended ? null : state,
      appVersion: app.getVersion(),
      fields: inspectRaw(raw),
      nudges: ended ? [] : getNudges(state, matchStore.active?.samples, matchStore.nudgeSettings),
      focus: ended ? '' : matchStore.focus,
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

async function saveFocusRating(matchId, rating) {
  const match = matchStore.history.find((entry) => entry.id === String(matchId || ''));
  if (!match) throw new Error('That saved match could not be found.');
  match.focusFollowed = cleanFocusRating(rating);
  await saveMatchStore();
  return { match: getMatchDetails(match) };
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
      previous: previousMatchLines(matchStore.history, match.id),
      style: matchStore.reviewStyle,
      model: matchStore.reviewModel,
      language: matchStore.reviewLanguage
    });
    match.notes = cleanedNotes;
    match.review = review;
    await saveMatchStore();
    return { review, match: getMatchDetails(match) };
  } finally {
    analysisInProgress = false;
  }
}

const SYNC_TIMEOUT_MS = 90000; // a sleeping Render service can take a while to wake

async function readSyncConfig() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    const config = JSON.parse(safeStorage.decryptString(await fs.readFile(syncFile)));
    return config?.url && config?.token ? { url: normalizeServerUrl(config.url), token: String(config.token) } : null;
  } catch {
    return null;
  }
}

async function saveSyncConfig(url, token) {
  const cleanUrl = normalizeServerUrl(url);
  const cleanToken = String(token || '').trim();
  if (cleanToken.length < 16) throw new Error('Enter the access token (COACH_TOKEN) from your web service.');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure storage is unavailable on this system.');
  const encrypted = safeStorage.encryptString(JSON.stringify({ url: cleanUrl, token: cleanToken }));
  const temporaryFile = `${syncFile}.tmp`;
  await fs.writeFile(temporaryFile, encrypted, { mode: 0o600 });
  await fs.rename(temporaryFile, syncFile);
  return cleanUrl;
}

// Remembers the outcome so a failed automatic sync is not silent.
async function syncToServer() {
  try {
    const result = await runSync();
    matchStore.lastSync = { at: Date.now(), ok: true, message: result.message };
    await saveMatchStore();
    return result;
  } catch (error) {
    if (!/already running|Save your web service|no saved matches/.test(error.message)) {
      matchStore.lastSync = { at: Date.now(), ok: false, message: String(error.message).slice(0, 200) };
      await saveMatchStore().catch(() => {});
    }
    throw error;
  }
}

async function runSync() {
  if (syncInProgress) throw new Error('A sync is already running.');
  const config = await readSyncConfig();
  if (!config) throw new Error('Save your web service address and token first.');
  if (matchStore.history.length === 0) throw new Error('There are no saved matches to sync.');

  syncInProgress = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);
  try {
    let response;
    try {
      response = await fetch(`${config.url}/api/sync`, {
        method: 'POST',
        signal: controller.signal,
        headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ matches: matchStore.history })
      });
    } catch (error) {
      throw new Error(error?.name === 'AbortError'
        ? 'The web service took too long to answer. If it was asleep, try again.'
        : 'Could not reach the web service. Check the address and your connection.');
    }
    const body = await response.json().catch(() => ({}));
    if (response.status === 401) throw new Error('The web service rejected the access token.');
    if (response.status === 429) throw new Error('The web service says too many attempts. Wait a few minutes.');
    if (!response.ok) throw new Error(String(body?.error || `Sync failed (HTTP ${response.status}).`).slice(0, 200));
    return { ...body, message: describeSyncResult(body) };
  } finally {
    clearTimeout(timeout);
    syncInProgress = false;
  }
}

const MIN_TREND_MATCHES = 3;

async function reviewRecentMatches() {
  const now = Date.now();
  if (analysisInProgress) throw new Error('A review is already running.');
  if (now - lastAnalysisAt < ANALYSIS_COOLDOWN_MS) throw new Error('Please wait a moment before requesting another review.');
  if (matchStore.active || (lastGameSuccessAt && now - lastGameSuccessAt < MATCH_END_GRACE_MS)) {
    throw new Error('Wait until League has left the live match before requesting a review.');
  }

  const lines = recentMatchLines(matchStore.history, 5);
  if (lines.length < MIN_TREND_MATCHES) {
    throw new Error(`Save at least ${MIN_TREND_MATCHES} complete matches first (partial captures do not count).`);
  }
  const apiKey = await readSavedKey();
  if (!apiKey) throw new Error('Add your Groq API key first.');

  analysisInProgress = true;
  lastAnalysisAt = now;
  try {
    const review = await requestTrendReview(apiKey, lines, {
      style: matchStore.reviewStyle,
      model: matchStore.reviewModel,
      language: matchStore.reviewLanguage
    });
    return { review, matchCount: lines.length };
  } finally {
    analysisInProgress = false;
  }
}

// Opt-in: review a normally-ended match without a click. Errors are ignored on
// purpose; the manual Analyze button still works and shows the reason.
async function autoReviewLatest() {
  const match = matchStore.history[0];
  if (!match || match.review || match.endReason !== 'game_end_event') return;
  try {
    await analyzeLastMatch(match.id, match.notes || '');
  } catch {
    // ignored: no key, rate limit, offline, etc.
  }
}

async function loadWindowState() {
  try {
    windowState = sanitizeWindowState(JSON.parse(await fs.readFile(windowFile, 'utf8')));
  } catch {
    windowState = sanitizeWindowState();
  }
  const workAreas = screen.getAllDisplays().map((display) => display.workArea);
  if (!isVisibleOnAny(windowState.bounds, workAreas)) windowState.bounds = null;
}

async function saveWindowState() {
  try {
    const temporaryFile = `${windowFile}.tmp`;
    await fs.writeFile(temporaryFile, JSON.stringify(windowState), { mode: 0o600 });
    await fs.rename(temporaryFile, windowFile);
  } catch {
    // Position memory is a convenience; never let it break the app.
  }
}

function rememberWindowBounds() {
  if (!mainWindow || mainWindow.isMinimized()) return;
  windowState.bounds = mainWindow.getNormalBounds();
  clearTimeout(windowSaveTimer);
  windowSaveTimer = setTimeout(saveWindowState, 500);
}

function createWindow() {
  const saved = windowState.bounds;
  mainWindow = new BrowserWindow({
    width: saved?.width || 420,
    height: saved?.height || 760,
    ...(saved ? { x: saved.x, y: saved.y } : {}),
    minWidth: 360,
    minHeight: 600,
    resizable: true,
    frame: false,
    alwaysOnTop: windowState.alwaysOnTop,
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
  mainWindow.on('resize', rememberWindowBounds);
  mainWindow.on('move', rememberWindowBounds);
  mainWindow.on('closed', () => { mainWindow = null; });
}

function ipcResult(task) {
  return Promise.resolve()
    .then(task)
    .then((value) => ({ ok: true, ...value }))
    .catch((error) => ({ ok: false, error: error.message || 'Unexpected app error.' }));
}

// Two copies would fight over the match file and the global shortcut.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

app.whenReady().then(async () => {
  if (!app.hasSingleInstanceLock()) return;
  keyFile = path.join(app.getPath('userData'), 'groq-key.enc');
  syncFile = path.join(app.getPath('userData'), 'sync.enc');
  matchFile = path.join(app.getPath('userData'), 'match-history.json');
  windowFile = path.join(app.getPath('userData'), 'window-state.json');
  await loadMatchStore();
  await loadWindowState();
  createWindow();

  // With automatic sync on, catch up on anything missed while the app was closed.
  // The outcome is saved as the "last sync" status; failures stay quiet.
  if (matchStore.autoSync && matchStore.history.length > 0) {
    setTimeout(() => syncToServer().catch(() => {}), 15000);
  }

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
ipcMain.handle('match:save-focus-rating', (_event, payload) => ipcResult(async () => saveFocusRating(payload?.matchId, payload?.rating)));
const MAX_BACKUP_BYTES = 40 * 1024 * 1024;

ipcMain.handle('backup:export', () => ipcResult(async () => {
  if (matchStore.history.length === 0) throw new Error('There are no saved matches to back up.');
  const choice = await dialog.showSaveDialog(mainWindow, {
    title: 'Back up League Coach data',
    defaultPath: path.join(app.getPath('documents'), 'league-coach-backup.json'),
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (choice.canceled || !choice.filePath) return { done: false };
  const backup = { app: 'league-coach', format: 1, exportedAt: new Date().toISOString(), matches: matchStore.history };
  await fs.writeFile(choice.filePath, JSON.stringify(backup), 'utf8');
  return { done: true, count: matchStore.history.length };
}));
ipcMain.handle('backup:import', () => ipcResult(async () => {
  const choice = await dialog.showOpenDialog(mainWindow, {
    title: 'Restore League Coach backup',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (choice.canceled || !choice.filePaths?.[0]) return { done: false };
  const stats = await fs.stat(choice.filePaths[0]);
  if (stats.size > MAX_BACKUP_BYTES) throw new Error('That file is too large to be a League Coach backup.');
  let parsed;
  try {
    parsed = JSON.parse(await fs.readFile(choice.filePaths[0], 'utf8'));
  } catch {
    throw new Error('That file is not a valid League Coach backup.');
  }
  if (parsed?.app !== 'league-coach' || !Array.isArray(parsed.matches)) {
    throw new Error('That file is not a League Coach backup.');
  }
  const merged = mergeImportedMatches(matchStore.history, parsed.matches);
  matchStore.history = merged.history;
  await saveMatchStore();
  return { done: true, added: merged.added, skipped: merged.skipped };
}));
ipcMain.handle('match:export', () => ipcResult(async () => {
  if (matchStore.history.length === 0) throw new Error('There are no saved matches to export.');
  const choice = await dialog.showSaveDialog(mainWindow, {
    title: 'Export saved matches',
    defaultPath: path.join(app.getPath('documents'), 'league-coach-matches.csv'),
    filters: [{ name: 'CSV', extensions: ['csv'] }]
  });
  if (choice.canceled || !choice.filePath) return { exported: false };
  await fs.writeFile(choice.filePath, `\uFEFF${toCsv(getMatchHistory())}`, 'utf8');
  return { exported: true, count: matchStore.history.length };
}));
ipcMain.handle('history-limit:get', () => ipcResult(async () => ({ limit: matchStore.historyLimit })));
ipcMain.handle('history-limit:save', (_event, limit) => ipcResult(async () => {
  matchStore.historyLimit = normalizeHistoryLimit(limit);
  await saveMatchStore();
  return { limit: matchStore.historyLimit };
}));
ipcMain.handle('nudges:get', () => ipcResult(async () => ({ settings: matchStore.nudgeSettings })));
ipcMain.handle('nudges:save', (_event, settings) => ipcResult(async () => {
  matchStore.nudgeSettings = normalizeNudgeSettings(settings);
  await saveMatchStore();
  return { settings: matchStore.nudgeSettings };
}));
ipcMain.handle('auto:get', () => ipcResult(async () => ({ autoReview: matchStore.autoReview })));
ipcMain.handle('auto:save', (_event, enabled) => ipcResult(async () => {
  matchStore.autoReview = enabled === true;
  await saveMatchStore();
  return { autoReview: matchStore.autoReview };
}));
ipcMain.handle('sync:get', () => ipcResult(async () => {
  const config = await readSyncConfig();
  return { configured: Boolean(config), url: config?.url || '', autoSync: matchStore.autoSync, lastSync: describeLastSync(matchStore.lastSync) };
}));
ipcMain.handle('sync:save', (_event, payload) => ipcResult(async () => ({ url: await saveSyncConfig(payload?.url, payload?.token) })));
ipcMain.handle('sync:remove', () => ipcResult(async () => {
  await fs.rm(syncFile, { force: true });
  matchStore.autoSync = false;
  await saveMatchStore();
  return {};
}));
ipcMain.handle('sync:auto', (_event, enabled) => ipcResult(async () => {
  if (enabled === true && !(await readSyncConfig())) throw new Error('Save your web service address and token first.');
  matchStore.autoSync = enabled === true;
  await saveMatchStore();
  return { autoSync: matchStore.autoSync };
}));
ipcMain.handle('sync:open', () => ipcResult(async () => {
  const config = await readSyncConfig(); // the address was validated (https or localhost) when saved
  if (!config) throw new Error('Save your web service address and token first.');
  await shell.openExternal(config.url);
  return {};
}));
ipcMain.handle('sync:run', () => ipcResult(syncToServer));
ipcMain.handle('language:get', () => ipcResult(async () => ({ language: matchStore.reviewLanguage })));
ipcMain.handle('language:save', (_event, language) => ipcResult(async () => {
  matchStore.reviewLanguage = normalizeReviewLanguage(language);
  await saveMatchStore();
  return { language: matchStore.reviewLanguage };
}));
ipcMain.handle('model:get', () => ipcResult(async () => ({ model: matchStore.reviewModel })));
ipcMain.handle('model:save', (_event, model) => ipcResult(async () => {
  matchStore.reviewModel = normalizeModel(model);
  await saveMatchStore();
  return { model: matchStore.reviewModel };
}));
ipcMain.handle('style:get', () => ipcResult(async () => ({ style: matchStore.reviewStyle })));
ipcMain.handle('style:save', (_event, style) => ipcResult(async () => {
  matchStore.reviewStyle = normalizeReviewStyle(style);
  await saveMatchStore();
  return { style: matchStore.reviewStyle };
}));
ipcMain.handle('focus:get', () => ipcResult(async () => ({ focus: matchStore.focus })));
ipcMain.handle('focus:save', (_event, focus) => ipcResult(async () => {
  matchStore.focus = cleanFocus(focus);
  await saveMatchStore();
  return { focus: matchStore.focus };
}));
ipcMain.handle('match:delete-one', (_event, matchId) => ipcResult(async () => {
  const before = matchStore.history.length;
  matchStore.history = matchStore.history.filter((entry) => entry.id !== String(matchId || ''));
  if (matchStore.history.length === before) throw new Error('That saved match could not be found.');
  await saveMatchStore();
  return {};
}));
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
ipcMain.handle('coach:trend', () => ipcResult(reviewRecentMatches));
ipcMain.handle('window:get-pin', () => ipcResult(async () => ({ alwaysOnTop: windowState.alwaysOnTop })));
ipcMain.handle('window:set-pin', (_event, enabled) => ipcResult(async () => {
  windowState.alwaysOnTop = enabled === true;
  mainWindow?.setAlwaysOnTop(windowState.alwaysOnTop);
  await saveWindowState();
  return { alwaysOnTop: windowState.alwaysOnTop };
}));
ipcMain.handle('window:minimize', () => mainWindow?.minimize());
ipcMain.handle('window:close', () => mainWindow?.hide());

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
