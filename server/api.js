'use strict';

const { bearerToken, createThrottle, tokensMatch } = require('./auth');
const { normalizeSettings } = require('./settings');
const { SERVER_MAX_MATCHES, mergeSyncedMatches } = require('./sync-merge');
const {
  cleanFocusRating,
  previousMatchLines,
  recentMatchLines,
  summarizeMatch
} = require('../coach-mvp/src/match-recorder');
const { requestGroqReview, requestTrendReview } = require('../coach-mvp/src/groq-client');
const { extractFocus } = require('../coach-mvp/src/focus-text');
const { toCsv } = require('../coach-mvp/src/export-csv');
const { championOptions, filterByChampion, summarizeProgress } = require('../coach-mvp/src/progress');

const MAX_SYNC_MATCHES = 500;
const MAX_NOTES = 900;
const ANALYSIS_COOLDOWN_MS = 5000;
const MIN_TREND_MATCHES = 3;
const ID_PATTERN = '[A-Za-z0-9._-]{1,80}';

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

// The whole API as one function: request in, {status, body} out. It knows nothing
// about Express, so it can be tested directly. index.js connects it to Express.
function createApi(options = {}) {
  const token = String(options.token || '');
  if (token.length < 16) throw new Error('COACH_TOKEN must be set to at least 16 characters.');
  const repo = options.repo;
  if (!repo) throw new Error('A repo is required.');
  const groqApiKey = String(options.groqApiKey || '');
  const fetchImpl = options.fetchImpl;
  const throttle = createThrottle(options.throttle);
  const now = options.now || Date.now;
  let analysisInProgress = false;
  let lastAnalysisAt = 0;

  async function settings() {
    return normalizeSettings(await repo.getSettings());
  }

  async function findMatch(id) {
    const match = (await repo.list(SERVER_MAX_MATCHES)).find((entry) => entry.id === id);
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

  async function route({ method, path, query = {}, body = {}, ip = 'unknown', headers = {} }) {
    if (throttle.isBlocked(ip)) throw new HttpError(429, 'Too many wrong tokens. Try again later.');
    if (!tokensMatch(bearerToken({ headers }), token)) {
      throttle.recordFailure(ip);
      throw new HttpError(401, 'Missing or wrong token.');
    }
    throttle.reset(ip);

    if (method === 'GET' && path === '/api/state') {
      const history = await repo.list(SERVER_MAX_MATCHES);
      return {
        matches: history.map(matchDetails).filter(Boolean),
        settings: await settings(),
        hasGroqKey: Boolean(groqApiKey),
        lastSyncAt: (await repo.getLastSync()) || null
      };
    }

    if (method === 'GET' && path === '/api/progress') {
      const summaries = (await repo.list(SERVER_MAX_MATCHES)).map(matchDetails).filter(Boolean);
      const champion = typeof query.champion === 'string' ? query.champion : '';
      // Newest saved review that has a usable "Next practice focus" line.
      const latestFocus = summaries.map((match) => extractFocus(match.review)).find(Boolean) || '';
      return { champions: championOptions(summaries), latestFocus, ...summarizeProgress(filterByChampion(summaries, champion)) };
    }

    if (method === 'GET' && path === '/api/export') {
      const summaries = (await repo.list(SERVER_MAX_MATCHES)).map(matchDetails).filter(Boolean);
      return { csv: `\uFEFF${toCsv(summaries)}`, count: summaries.length };
    }

    // Same file format as the desktop app's backup, so it can be restored there.
    if (method === 'GET' && path === '/api/backup') {
      const history = await repo.list(SERVER_MAX_MATCHES);
      return { app: 'league-coach', format: 1, exportedAt: new Date(now()).toISOString(), matches: history };
    }

    if (method === 'POST' && path === '/api/sync') {
      if (!Array.isArray(body.matches) || body.matches.length > MAX_SYNC_MATCHES) {
        throw new HttpError(400, 'Expected a matches array of up to 500 matches.');
      }
      const existing = await repo.list(SERVER_MAX_MATCHES);
      const before = new Map(existing.map((match) => [match.id, JSON.stringify(match)]));
      const removed = new Set(await repo.listDeleted());
      const incoming = body.matches.filter((match) => !removed.has(match?.id));
      const merged = mergeSyncedMatches(existing, incoming);
      merged.skipped += body.matches.length - incoming.length;
      const kept = new Set(merged.history.map((match) => match.id));
      await repo.upsertMany(merged.history.filter((match) => before.get(match.id) !== JSON.stringify(match)));
      await repo.removeMany(existing.filter((match) => !kept.has(match.id)).map((match) => match.id));
      await repo.setLastSync(now());
      return { added: merged.added, updated: merged.updated, skipped: merged.skipped, total: merged.history.length };
    }

    if (method === 'PUT' && path === '/api/settings') {
      const next = normalizeSettings(body);
      await repo.setSettings(next);
      return { settings: next };
    }

    if (method === 'POST' && path === '/api/trend-review') {
      const history = await repo.list(SERVER_MAX_MATCHES);
      const lines = recentMatchLines(history, 5);
      if (lines.length < MIN_TREND_MATCHES) {
        throw new HttpError(400, `Save at least ${MIN_TREND_MATCHES} complete matches first (partial captures do not count).`);
      }
      beginAnalysis();
      const review = await callGroq(async () => requestTrendReview(groqApiKey, lines, { ...(await settings()), fetchImpl }));
      return { review, matchCount: lines.length };
    }

    const matchRoute = new RegExp(`^/api/matches/(${ID_PATTERN})(?:/(notes|focus-rating|review))?$`).exec(path);
    if (matchRoute) {
      const [, id, action] = matchRoute;

      if (method === 'DELETE' && !action) {
        if (!(await repo.remove(id))) throw new HttpError(404, 'That saved match could not be found.');
        return { ok: true };
      }
      if (method === 'PUT' && action === 'notes') {
        const match = await findMatch(id);
        match.notes = String(body.notes || '').slice(0, MAX_NOTES);
        await repo.upsertMany([match]);
        return { match: matchDetails(match) };
      }
      if (method === 'PUT' && action === 'focus-rating') {
        const match = await findMatch(id);
        match.focusFollowed = match.focus ? cleanFocusRating(body.rating) : '';
        await repo.upsertMany([match]);
        return { match: matchDetails(match) };
      }
      if (method === 'POST' && action === 'review') {
        const match = await findMatch(id);
        const summary = summarizeMatch(match);
        if (!summary) throw new HttpError(400, 'That match has no recorded data.');
        beginAnalysis();
        const history = await repo.list(SERVER_MAX_MATCHES);
        const review = await callGroq(async () => requestGroqReview(groqApiKey, summary, match.notes || '', {
          ...(await settings()),
          fetchImpl,
          previous: previousMatchLines(history, match.id)
        }));
        match.review = review;
        await repo.upsertMany([match]);
        return { review, match: matchDetails(match) };
      }
    }

    throw new HttpError(404, 'Not found.');
  }

  return {
    async handle(request) {
      try {
        return { status: 200, body: await route(request) };
      } catch (error) {
        if (error instanceof HttpError) return { status: error.status, body: { error: error.message } };
        console.error('Unhandled error:', error?.message);
        return { status: 500, body: { error: 'Unexpected server error.' } };
      }
    }
  };
}

module.exports = { HttpError, createApi };
