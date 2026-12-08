'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('./server');

const TOKEN = 'test-token-0123456789';
const GROQ_KEY = `gsk_${'a'.repeat(30)}`;

function sampleMatch(id, endedAt, extra = {}) {
  const samples = [];
  for (const [seconds, cs, deaths] of [[30, 2, 0], [600, 70, 1], [900, 110, 2]]) {
    samples.push({ gameTimeSeconds: seconds, gameTime: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`, cs, deaths, kills: 1, assists: 1, gold: 300 });
  }
  return { id, startedAt: endedAt - 1000, endedAt, champion: 'Ahri', position: 'MIDDLE', result: 'Win', endReason: 'game_end_event', samples, ...extra };
}

async function start(options = {}) {
  const dataDir = options.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'coach-'));
  const groqCalls = [];
  const fetchImpl = async (url, init) => {
    groqCalls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ choices: [{ message: { content: 'Numbers\nGood.\n\nLimits\nSparse.\n\nNext practice focus\nWard more.' } }] }) };
  };
  const app = createApp({ token: TOKEN, groqApiKey: options.groqApiKey ?? GROQ_KEY, dataDir, fetchImpl, now: options.now });
  await app.load();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, route, body, token = TOKEN) => {
    const response = await fetch(base + route, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: response.status, json, text, headers: response.headers };
  };
  return { app, call, base, dataDir, groqCalls, close: () => new Promise((resolve) => app.server.close(resolve)) };
}

test('refuses to start without a long enough token', () => {
  assert.throws(() => createApp({ token: 'short', dataDir: os.tmpdir() }), /at least 16/);
});

test('health check is open, API needs the token, pages carry security headers', async () => {
  const s = await start();
  try {
    assert.equal((await s.call('GET', '/healthz', undefined, '')).status, 200);
    assert.equal((await s.call('GET', '/api/state', undefined, '')).status, 401);
    assert.equal((await s.call('GET', '/api/state', undefined, 'wrong-token-wrong-token')).status, 401);
    assert.equal((await s.call('GET', '/api/state')).status, 200);
    const page = await s.call('GET', '/', undefined, '');
    assert.equal(page.status, 200);
    assert.match(page.text, /League Coach/);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  } finally { await s.close(); }
});

test('only whitelisted files are served; traversal and unknown paths are 404', async () => {
  const s = await start();
  try {
    assert.equal((await s.call('GET', '/progress.js', undefined, '')).status, 200);
    assert.equal((await s.call('GET', '/app.js', undefined, '')).status, 200);
    for (const bad of ['/server.js', '/../server.js', '/..%2fserver.js', '/package.json', '/coach-data.json', '/%2e%2e/package.json']) {
      assert.equal((await s.call('GET', bad, undefined, '')).status, 404, bad);
    }
    assert.equal((await s.call('POST', '/', {}, '')).status, 404);
  } finally { await s.close(); }
});

test('sync adds matches, skips duplicates and persists across a restart', async () => {
  const s = await start();
  const first = await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000), sampleMatch('m2', 2000), { id: 'bad' }] });
  assert.deepEqual(first.json, { added: 2, updated: 0, skipped: 1, total: 2 });
  const again = await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000)] });
  assert.equal(again.json.added, 0);
  const state = await s.call('GET', '/api/state');
  assert.deepEqual(state.json.matches.map((m) => m.id), ['m2', 'm1']);
  assert.equal(state.json.matches[0].csAt10, 70);
  assert.equal(state.json.hasGroqKey, true);
  await s.close();

  const restarted = await start({ dataDir: s.dataDir });
  try {
    assert.equal((await restarted.call('GET', '/api/state')).json.matches.length, 2);
  } finally { await restarted.close(); }
});

test('sync validates the body', async () => {
  const s = await start();
  try {
    assert.equal((await s.call('POST', '/api/sync', { matches: 'nope' })).status, 400);
    assert.equal((await s.call('POST', '/api/sync', { matches: new Array(501).fill({}) })).status, 400);
    const raw = await fetch(`${s.base}/api/sync`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: '{not json' });
    assert.equal(raw.status, 400);
  } finally { await s.close(); }
});

test('notes, focus rating and delete work and unknown ids are 404', async () => {
  const s = await start();
  try {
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
  } finally { await s.close(); }
});

test('review calls Groq with the server key and settings, saves the review, and rate-limits', async () => {
  let time = 100000;
  const s = await start({ now: () => time });
  try {
    await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000, { notes: 'my notes' })] });
    await s.call('PUT', '/api/settings', { style: 'blunt', model: 'openai/gpt-oss-120b', language: 'vi' });
    const review = await s.call('POST', '/api/matches/m1/review');
    assert.equal(review.status, 200);
    assert.match(review.json.review, /Next practice focus/);
    assert.match(review.json.match.review, /Ward more/);
    const call = s.groqCalls[0];
    assert.equal(call.auth, `Bearer ${GROQ_KEY}`);
    assert.equal(call.body.model, 'openai/gpt-oss-120b');
    assert.match(call.body.messages[0].content, /Tone: blunt/);
    assert.match(call.body.messages[0].content, /Vietnamese/);
    assert.match(call.body.messages[1].content, /my notes/);
    assert.equal((await s.call('POST', '/api/matches/m1/review')).status, 429);
    time += 6000;
    assert.equal((await s.call('POST', '/api/matches/m1/review')).status, 200);
  } finally { await s.close(); }
});

test('review is refused without a Groq key, and trend review needs 3 complete matches', async () => {
  const noKey = await start({ groqApiKey: '' });
  try {
    await noKey.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000)] });
    const result = await noKey.call('POST', '/api/matches/m1/review');
    assert.equal(result.status, 400);
    assert.match(result.json.error, /GROQ_API_KEY/);
    assert.equal((await noKey.call('GET', '/api/state')).json.hasGroqKey, false);
  } finally { await noKey.close(); }

  let time = 100000;
  const s = await start({ now: () => time });
  try {
    await s.call('POST', '/api/sync', { matches: [sampleMatch('m1', 1000), sampleMatch('m2', 2000)] });
    assert.equal((await s.call('POST', '/api/trend-review')).status, 400);
    await s.call('POST', '/api/sync', { matches: [sampleMatch('m3', 3000)] });
    const trend = await s.call('POST', '/api/trend-review');
    assert.equal(trend.status, 200);
    assert.equal(trend.json.matchCount, 3);
    assert.match(s.groqCalls[0].body.messages[1].content, /RECENT MATCHES/);
  } finally { await s.close(); }
});

test('too many wrong tokens from one address are throttled', async () => {
  const s = await start();
  try {
    let last = 0;
    for (let i = 0; i < 21; i += 1) last = (await s.call('GET', '/api/state', undefined, 'wrong-token-wrong-token')).status;
    assert.equal(last, 429);
    assert.equal((await s.call('GET', '/api/state')).status, 429);
  } finally { await s.close(); }
});

test('a damaged data file is set aside, not overwritten', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-'));
  fs.writeFileSync(path.join(dir, 'coach-data.json'), '{broken');
  const s = await start({ dataDir: dir });
  try {
    assert.equal((await s.call('GET', '/api/state')).json.matches.length, 0);
    assert.equal(fs.existsSync(path.join(dir, 'coach-data.json.corrupt')), true);
  } finally { await s.close(); }
});
