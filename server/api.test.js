'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApi } = require('./api');
const { createMemoryRepo } = require('./repo-memory');

const TOKEN = 'test-token-0123456789';
const GROQ_KEY = `gsk_${'a'.repeat(30)}`;

function sampleMatch(id, endedAt, extra = {}) {
  const samples = [];
  for (const [seconds, cs, deaths] of [[30, 2, 0], [600, 70, 1], [900, 110, 2]]) {
    samples.push({ gameTimeSeconds: seconds, gameTime: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`, cs, deaths, kills: 1, assists: 1, gold: 300 });
  }
  return { id, startedAt: endedAt - 1000, endedAt, champion: 'Ahri', position: 'MIDDLE', result: 'Win', endReason: 'game_end_event', samples, ...extra };
}

function start(options = {}) {
  const repo = options.repo || createMemoryRepo();
  const groqCalls = [];
  const fetchImpl = async (url, init) => {
    groqCalls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ choices: [{ message: { content: 'Numbers\nGood.\n\nLimits\nSparse.\n\nNext practice focus\nWard more.' } }] }) };
  };
  const api = createApi({ token: TOKEN, groqApiKey: options.groqApiKey ?? GROQ_KEY, repo, fetchImpl, now: options.now });
  const call = async (method, path, body, token = TOKEN, query) => {
    const out = await api.handle({
      method, path, query, body: body === undefined ? {} : body, ip: '1.2.3.4',
      headers: token ? { authorization: `Bearer ${token}` } : {}
    });
    return { status: out.status, json: out.body };
  };
  return { call, repo, groqCalls };
}

test('refuses to start without a long enough token or a repo', () => {
  assert.throws(() => createApi({ token: 'short', repo: createMemoryRepo() }), /at least 16/);
  assert.throws(() => createApi({ token: TOKEN }), /repo/);
});

test('every API route needs the token', async () => {
  const s = start();
  assert.equal((await s.call('GET', '/api/state', undefined, '')).status, 401);
  assert.equal((await s.call('GET', '/api/state', undefined, 'wrong-token-wrong-token')).status, 401);
  assert.equal((await s.call('POST', '/api/sync', { matches: [] }, '')).status, 401);
  assert.equal((await s.call('GET', '/api/state')).status, 200);
  assert.equal((await s.call('GET', '/api/nope')).status, 404);
});

test('sync adds matches, skips duplicates and stores them in the repo', async () => {
  const s = start();
  const first = await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000), sampleMatch('m2', 2000), { id: 'bad' }] });
  assert.deepEqual(first.json, { added: 2, updated: 0, skipped: 1, total: 2 });
  const again = await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000)] });
  assert.equal(again.json.added, 0);
  const state = await s.call('GET', '/api/state');
  assert.deepEqual(state.json.matches.map((m) => m.id), ['m2', 'm1']);
  assert.equal(state.json.matches[0].csAt10, 70);
  assert.equal(state.json.hasGroqKey, true);
  assert.equal((await s.repo.list()).length, 2);
});

test('state reports when the desktop last synced', async () => {
  const s = start({ now: () => 123456 });
  assert.equal((await s.call('GET', '/api/state')).json.lastSyncAt, null);
  await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000)] });
  assert.equal((await s.call('GET', '/api/state')).json.lastSyncAt, 123456);
});

test('sync fills only empty fields and never overwrites server edits', async () => {
  const s = start();
  await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000)] });
  await s.call('PUT', '/api/matches/m1/notes', { notes: 'server note' });
  const result = await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000, { notes: 'desktop note', review: 'desktop review' })] });
  assert.equal(result.json.updated, 1);
  const match = (await s.call('GET', '/api/state')).json.matches[0];
  assert.equal(match.notes, 'server note');
  assert.equal(match.review, 'desktop review');
});

test('sync keeps at most 200 matches and drops the oldest', async () => {
  const s = start();
  const matches = [];
  for (let i = 0; i < 250; i += 1) matches.push(sampleMatch(`m${i}`, 1000 + i));
  await s.call('POST', '/api/sync', { matches: matches.slice(0, 125) });
  const result = await s.call('POST', '/api/sync', { matches: matches.slice(125) });
  assert.equal(result.json.total, 200);
  const ids = (await s.repo.list(1000)).map((m) => m.id);
  assert.equal(ids.length, 200);
  assert.equal(ids.includes('m0'), false);
  assert.equal(ids.includes('m249'), true);
});

test('a match deleted on the web is not brought back by the next sync', async () => {
  const s = start();
  await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000), sampleMatch('m2', 2000)] });
  await s.call('DELETE', '/api/matches/m1');
  const again = await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000), sampleMatch('m2', 2000), sampleMatch('m3', 3000)] });
  assert.deepEqual(again.json, { added: 1, updated: 0, skipped: 2, total: 2 });
  assert.deepEqual((await s.call('GET', '/api/state')).json.matches.map((m) => m.id), ['m3', 'm2']);
});

test('sync validates the body', async () => {
  const s = start();
  assert.equal((await s.call('POST', '/api/sync', { matches: 'nope' })).status, 400);
  assert.equal((await s.call('POST', '/api/sync', { matches: new Array(501).fill({}) })).status, 400);
});

test('notes, focus rating and delete work and unknown ids are 404', async () => {
  const s = start();
  await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000, { focus: 'ward more' }), sampleMatch('m2', 2000)] });
  const notes = await s.call('PUT', '/api/matches/m1/notes', { notes: 'n'.repeat(2000) });
  assert.equal(notes.json.match.notes.length, 900);
  assert.equal((await s.call('PUT', '/api/matches/m1/focus-rating', { rating: 'partly' })).json.match.focusFollowed, 'partly');
  assert.equal((await s.call('PUT', '/api/matches/m1/focus-rating', { rating: 'bogus' })).json.match.focusFollowed, '');
  assert.equal((await s.call('PUT', '/api/matches/m2/focus-rating', { rating: 'yes' })).json.match.focusFollowed, '');
  assert.equal((await s.call('PUT', '/api/matches/nope/notes', { notes: 'x' })).status, 404);
  assert.equal((await s.call('DELETE', '/api/matches/m1')).status, 200);
  assert.equal((await s.call('DELETE', '/api/matches/m1')).status, 404);
  assert.equal((await s.call('GET', '/api/state')).json.matches.length, 1);
});

test('progress returns rows, averages and champion options, and filters by champion', async () => {
  const s = start();
  await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000), sampleMatch('m2', 2000, { champion: 'Zed' })] });
  const all = await s.call('GET', '/api/progress');
  assert.deepEqual(all.json.champions, ['Ahri', 'Zed']);
  assert.equal(all.json.rows.length, 2);
  const zed = await s.call('GET', '/api/progress', undefined, TOKEN, { champion: 'Zed' });
  assert.equal(zed.json.rows.length, 1);
  assert.equal(zed.json.rows[0].champion, 'Zed');
});

test('progress includes the latest practice focus from saved reviews', async () => {
  let time = 100000;
  const s = start({ now: () => time });
  await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000)] });
  assert.equal((await s.call('GET', '/api/progress')).json.latestFocus, '');
  await s.call('POST', '/api/matches/m1/review');
  assert.equal((await s.call('GET', '/api/progress')).json.latestFocus, 'Ward more.');
});

test('export returns a CSV of all matches', async () => {
  const s = start();
  assert.equal((await s.call('GET', '/api/export', undefined, '')).status, 401);
  await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000), sampleMatch('m2', 2000, { champion: 'Zed' })] });
  const out = await s.call('GET', '/api/export');
  assert.equal(out.json.count, 2);
  assert.equal(out.json.csv.charCodeAt(0), 0xFEFF);
  assert.match(out.json.csv, /Date,Champion/);
  assert.match(out.json.csv, /Zed/);
});

test('backup uses the desktop backup format and can be merged by the desktop importer', async () => {
  const { mergeImportedMatches } = require('../coach-mvp/src/match-recorder');
  const s = start({ now: () => 1000 });
  await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000, { notes: 'kept' }), sampleMatch('m2', 2000)] });
  const backup = (await s.call('GET', '/api/backup')).json;
  assert.equal(backup.app, 'league-coach');
  assert.equal(backup.format, 1);
  assert.equal(backup.matches.length, 2);
  const merged = mergeImportedMatches([], JSON.parse(JSON.stringify(backup.matches)));
  assert.equal(merged.added, 2);
  assert.equal(merged.history.find((m) => m.id === 'm1').notes, 'kept');
});

test('settings are normalized and used by reviews; reviews are saved and rate-limited', async () => {
  let time = 100000;
  const s = start({ now: () => time });
  await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000, { notes: 'my notes' })] });
  const saved = await s.call('PUT', '/api/settings', { style: 'blunt', model: 'openai/gpt-oss-120b', language: 'vi' });
  assert.deepEqual(saved.json.settings, { style: 'blunt', model: 'openai/gpt-oss-120b', language: 'vi' });
  assert.equal((await s.call('PUT', '/api/settings', { style: 'evil', model: 'x', language: 'zz' })).json.settings.style, 'balanced');
  await s.call('PUT', '/api/settings', { style: 'blunt', model: 'openai/gpt-oss-120b', language: 'vi' });

  const review = await s.call('POST', '/api/matches/m1/review');
  assert.equal(review.status, 200);
  assert.match(review.json.match.review, /Ward more/);
  const call = s.groqCalls[0];
  assert.equal(call.auth, `Bearer ${GROQ_KEY}`);
  assert.equal(call.body.model, 'openai/gpt-oss-120b');
  assert.match(call.body.messages[0].content, /Tone: blunt/);
  assert.match(call.body.messages[0].content, /Vietnamese/);
  assert.match(call.body.messages[1].content, /my notes/);
  assert.equal((await s.repo.list())[0].review.includes('Ward more'), true);
  assert.equal((await s.call('POST', '/api/matches/m1/review')).status, 429);
  time += 6000;
  assert.equal((await s.call('POST', '/api/matches/m1/review')).status, 200);
});

test('a failing Groq call becomes a 502 and releases the lock', async () => {
  let time = 100000;
  const repo = createMemoryRepo();
  const api = createApi({
    token: TOKEN, groqApiKey: GROQ_KEY, repo, now: () => time,
    fetchImpl: async () => { throw new Error('network down'); }
  });
  await api.handle({ method: 'POST', path: '/api/sync', body: { matches: [sampleMatch('m1', 1000)] }, headers: { authorization: `Bearer ${TOKEN}` }, ip: 'x' });
  const request = { method: 'POST', path: '/api/matches/m1/review', headers: { authorization: `Bearer ${TOKEN}` }, ip: 'x' };
  assert.equal((await api.handle(request)).status, 502);
  time += 6000;
  assert.equal((await api.handle(request)).status, 502);
});

test('review is refused without a Groq key, and trend review needs 3 complete matches', async () => {
  const noKey = start({ groqApiKey: '' });
  await noKey.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000)] });
  const result = await noKey.call('POST', '/api/matches/m1/review');
  assert.equal(result.status, 400);
  assert.match(result.json.error, /GROQ_API_KEY/);
  assert.equal((await noKey.call('GET', '/api/state')).json.hasGroqKey, false);

  const s = start({ now: () => 100000 });
  await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000), sampleMatch('m2', 2000)] });
  assert.equal((await s.call('POST', '/api/trend-review')).status, 400);
  await s.call('POST', '/api/sync', { matches: [sampleMatch('m3', 3000)] });
  const trend = await s.call('POST', '/api/trend-review');
  assert.equal(trend.status, 200);
  assert.equal(trend.json.matchCount, 3);
  assert.match(s.groqCalls[0].body.messages[1].content, /RECENT MATCHES/);
});

test('too many wrong tokens from one address are throttled', async () => {
  const s = start();
  let last = 0;
  for (let i = 0; i < 21; i += 1) last = (await s.call('GET', '/api/state', undefined, 'wrong-token-wrong-token')).status;
  assert.equal(last, 429);
  assert.equal((await s.call('GET', '/api/state')).status, 429);
});

test('unexpected repo errors become a generic 500', async () => {
  const repo = createMemoryRepo();
  repo.list = async () => { throw new Error('secret connection string mongodb://user:pw@host'); };
  const api = createApi({ token: TOKEN, repo });
  const out = await api.handle({ method: 'GET', path: '/api/state', headers: { authorization: `Bearer ${TOKEN}` }, ip: 'x' });
  assert.equal(out.status, 500);
  assert.equal(JSON.stringify(out.body).includes('mongodb://'), false);
});
