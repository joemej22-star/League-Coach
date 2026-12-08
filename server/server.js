'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { bearerToken, createThrottle, tokensMatch } = require('./auth');
const { createStore, normalizeSettings } = require('./store');
const { mergeSyncedMatches } = require('./sync-merge');
const {
  cleanFocusRating,
  previousMatchLines,
  recentMatchLines,
  summarizeMatch
} = require('../coach-mvp/src/match-recorder');
const { requestGroqReview, requestTrendReview } = require('../coach-mvp/src/groq-client');

const MAX_BODY_BYTES = 25 * 1024 * 1024;
const MAX_SYNC_MATCHES = 500;
const MAX_NOTES = 900;
const ANALYSIS_COOLDOWN_MS = 5000;
const MIN_TREND_MATCHES = 3;
const ID_PATTERN = '[A-Za-z0-9._-]{1,80}';

const SRC = path.join(__dirname, '..', 'coach-mvp', 'src');
// Only these files are ever served. Nothing is looked up from the request path.
const STATIC_FILES = {
  '/': [path.join(__dirname, 'public', 'index.html'), 'text/html; charset=utf-8'],
  '/app.js': [path.join(__dirname, 'public', 'app.js'), 'text/javascript; charset=utf-8'],
  '/web.css': [path.join(__dirname, 'public', 'web.css'), 'text/css; charset=utf-8'],
  '/style.css': [path.join(SRC, 'style.css'), 'text/css; charset=utf-8'],
  '/progress.js': [path.join(SRC, 'progress.js'), 'text/javascript; charset=utf-8'],
  '/focus-text.js': [path.join(SRC, 'focus-text.js'), 'text/javascript; charset=utf-8']
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY'
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function matchDetails(match) {
  const summary = summarizeMatch(match);
  if (!summary) return null;
  return { ...summary, notes: String(match.notes || ''), review: String(match.review || '') };
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, 'Request body is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (size === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'Request body is not valid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function sendJson(res, status, value) {
  send(res, status, JSON.stringify(value), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
}

function createApp(options = {}) {
  const token = String(options.token || '');
  if (token.length < 16) throw new Error('COACH_TOKEN must be set to at least 16 characters.');
  const groqApiKey = String(options.groqApiKey || '');
  const fetchImpl = options.fetchImpl;
  const store = createStore(options.dataDir || path.join(process.cwd(), 'data'));
  const throttle = createThrottle(options.throttle);
  const now = options.now || Date.now;
  let analysisInProgress = false;
  let lastAnalysisAt = 0;

  const files = new Map(Object.entries(STATIC_FILES).map(([route, [file, type]]) => [route, { body: fs.readFileSync(file), type }]));

  function findMatch(id) {
    const match = store.history.find((entry) => entry.id === id);
    if (!match) throw new HttpError(404, 'That saved match could not be found.');
    return match;
  }

  function beginAnalysis() {
    if (!groqApiKey) throw new HttpError(400, 'The web service has no GROQ_API_KEY set.');
    if (analysisInProgress) throw new HttpError(429, 'A review is already running.');
    if (now() - lastAnalysisAt < ANALYSIS_COOLDOWN_MS) throw new HttpError(429, 'Please wait a moment before requesting another review.');
    analysisInProgress = true;
    lastAnalysisAt = now();
  }

  async function callGroq(task) {
    try {
      return await task();
    } catch (error) {
      throw new HttpError(502, error.message || 'The AI request failed.');
    } finally {
      analysisInProgress = false;
    }
  }

  const reviewOptions = () => ({ ...store.settings, fetchImpl });

  async function route(req, res, url) {
    const { pathname } = url;

    if (req.method === 'GET' && pathname === '/healthz') {
      send(res, 200, 'ok', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return;
    }

    if (!pathname.startsWith('/api/')) {
      const file = req.method === 'GET' ? files.get(pathname) : null;
      if (!file) throw new HttpError(404, 'Not found.');
      send(res, 200, file.body, { 'Content-Type': file.type, 'Cache-Control': 'no-cache' });
      return;
    }

    const address = req.socket.remoteAddress || 'unknown';
    if (throttle.isBlocked(address)) throw new HttpError(429, 'Too many wrong tokens. Try again later.');
    if (!tokensMatch(bearerToken(req), token)) {
      throttle.recordFailure(address);
      throw new HttpError(401, 'Missing or wrong token.');
    }
    throttle.reset(address);

    if (req.method === 'GET' && pathname === '/api/state') {
      sendJson(res, 200, {
        matches: store.history.map(matchDetails).filter(Boolean),
        settings: store.settings,
        hasGroqKey: Boolean(groqApiKey)
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/sync') {
      const body = await readJson(req);
      if (!Array.isArray(body.matches) || body.matches.length > MAX_SYNC_MATCHES) {
        throw new HttpError(400, 'Expected a matches array of up to 500 matches.');
      }
      const merged = mergeSyncedMatches(store.history, body.matches);
      store.history = merged.history;
      await store.save();
      sendJson(res, 200, { added: merged.added, updated: merged.updated, skipped: merged.skipped, total: store.history.length });
      return;
    }

    if (req.method === 'PUT' && pathname === '/api/settings') {
      store.settings = normalizeSettings(await readJson(req));
      await store.save();
      sendJson(res, 200, { settings: store.settings });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/trend-review') {
      const lines = recentMatchLines(store.history, 5);
      if (lines.length < MIN_TREND_MATCHES) {
        throw new HttpError(400, `Save at least ${MIN_TREND_MATCHES} complete matches first (partial captures do not count).`);
      }
      beginAnalysis();
      const review = await callGroq(() => requestTrendReview(groqApiKey, lines, reviewOptions()));
      sendJson(res, 200, { review, matchCount: lines.length });
      return;
    }

    const matchRoute = new RegExp(`^/api/matches/(${ID_PATTERN})(?:/(notes|focus-rating|review))?$`).exec(pathname);
    if (matchRoute) {
      const [, id, action] = matchRoute;

      if (req.method === 'DELETE' && !action) {
        findMatch(id);
        store.history = store.history.filter((entry) => entry.id !== id);
        await store.save();
        sendJson(res, 200, { ok: true });
        return;
      }
      if (req.method === 'PUT' && action === 'notes') {
        const match = findMatch(id);
        match.notes = String((await readJson(req)).notes || '').slice(0, MAX_NOTES);
        await store.save();
        sendJson(res, 200, { match: matchDetails(match) });
        return;
      }
      if (req.method === 'PUT' && action === 'focus-rating') {
        const match = findMatch(id);
        match.focusFollowed = match.focus ? cleanFocusRating((await readJson(req)).rating) : '';
        await store.save();
        sendJson(res, 200, { match: matchDetails(match) });
        return;
      }
      if (req.method === 'POST' && action === 'review') {
        const match = findMatch(id);
        const summary = summarizeMatch(match);
        if (!summary) throw new HttpError(400, 'That match has no recorded data.');
        beginAnalysis();
        const review = await callGroq(() => requestGroqReview(groqApiKey, summary, match.notes || '', {
          ...reviewOptions(),
          previous: previousMatchLines(store.history, match.id)
        }));
        match.review = review;
        await store.save();
        sendJson(res, 200, { review, match: matchDetails(match) });
        return;
      }
    }

    throw new HttpError(404, 'Not found.');
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    route(req, res, url).catch((error) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      const status = error instanceof HttpError ? error.status : 500;
      const message = error instanceof HttpError ? error.message : 'Unexpected server error.';
      if (!(error instanceof HttpError)) console.error('Unhandled error:', error?.message);
      sendJson(res, status, { error: message });
    });
  });

  return { server, store, load: () => store.load() };
}

async function main() {
  const token = process.env.COACH_TOKEN || '';
  if (token.length < 16) {
    console.error('Set COACH_TOKEN to a secret of at least 16 characters (see server/README.md).');
    process.exit(1);
  }
  const app = createApp({
    token,
    groqApiKey: process.env.GROQ_API_KEY,
    dataDir: process.env.DATA_DIR
  });
  await app.load();
  const port = Number(process.env.PORT) || 10000;
  app.server.listen(port, '0.0.0.0', () => console.log(`League Coach web service listening on port ${port}`));
  process.on('SIGTERM', () => app.server.close(() => process.exit(0)));
}

if (require.main === module) main();

module.exports = { createApp };
