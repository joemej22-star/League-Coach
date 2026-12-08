'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  GROQ_API_URL,
  GROQ_MODEL,
  buildGroqRequestBody,
  extractGroqResponseText,
  getGroqErrorMessage,
  isValidGroqApiKey,
  requestGroqReview
} = require('./groq-client');

const API_KEY = `gsk_${'a'.repeat(48)}`;
const SUMMARY = {
  champion: 'Ahri',
  duration: '32:10',
  sampleCount: 65,
  csGained: 180,
  deathsAdded: 4,
  last: { kda: '6/4/8', cs: 220, gold: 14500 },
  endReason: 'game_end_event'
};

function fakeResponse({ status = 200, body = {}, retryAfter = null } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => name.toLowerCase() === 'retry-after' ? retryAfter : null },
    json: async () => body
  };
}

test('accepts Groq key format and rejects OpenAI or malformed keys', () => {
  assert.equal(isValidGroqApiKey(API_KEY), true);
  assert.equal(isValidGroqApiKey('sk-proj-openai-key-that-is-long-enough'), false);
  assert.equal(isValidGroqApiKey('gsk_short'), false);
  assert.equal(isValidGroqApiKey(''), false);
});

test('builds a minimal Groq Chat Completions request', () => {
  const payload = buildGroqRequestBody(SUMMARY, 'I struggled with farming.');
  assert.equal(payload.model, GROQ_MODEL);
  assert.equal(payload.messages[0].role, 'system');
  assert.equal(payload.messages[1].role, 'user');
  assert.match(payload.messages[1].content, /Ahri/);
  assert.match(payload.messages[1].content, /I struggled with farming/);
  assert.equal(payload.stream, false);
  assert.equal(payload.max_completion_tokens, 2000);
  assert.equal(payload.reasoning_effort, 'low');
  assert.equal(Object.hasOwn(payload, 'tools'), false);
});

test('extracts ordinary and segmented chat message content', () => {
  assert.equal(extractGroqResponseText({
    choices: [{ message: { content: '  Good review.  ' } }]
  }), 'Good review.');
  assert.equal(extractGroqResponseText({
    choices: [{ message: { content: [{ type: 'text', text: 'Numbers: fine' }, { type: 'text', text: 'Limits: sparse' }] } }]
  }), 'Numbers: fine\nLimits: sparse');
  assert.equal(extractGroqResponseText({ choices: [{ message: { content: null } }] }), '');
});

test('maps key, rate-limit and server errors to useful messages', () => {
  assert.match(getGroqErrorMessage(401, {}), /Groq rejected the API key/);
  assert.match(getGroqErrorMessage(429, {}, '30'), /30 seconds/);
  assert.match(getGroqErrorMessage(429, {}), /rate limit/);
  assert.match(getGroqErrorMessage(503, {}), /temporarily unavailable/);
  assert.match(getGroqErrorMessage(400, { error: { message: 'bad model' } }), /bad model/);
});

test('sends authenticated request to Groq and returns the review', async () => {
  let requestedUrl;
  let requestedOptions;
  const review = 'Numbers\nCS was steady.\n\nLimits\nOnly sparse snapshots are available.\n\nNext practice focus\nReview early farming.';

  const result = await requestGroqReview(API_KEY, SUMMARY, 'I missed some waves.', {
    fetchImpl: async (url, options) => {
      requestedUrl = url;
      requestedOptions = options;
      return fakeResponse({ body: { choices: [{ message: { content: review } }] } });
    }
  });

  assert.equal(requestedUrl, GROQ_API_URL);
  assert.equal(requestedOptions.method, 'POST');
  assert.equal(requestedOptions.headers.Authorization, `Bearer ${API_KEY}`);
  assert.equal(JSON.parse(requestedOptions.body).model, GROQ_MODEL);
  assert.equal(result, review);
});

test('returns a helpful error for Groq rate limits', async () => {
  await assert.rejects(
    requestGroqReview(API_KEY, SUMMARY, '', {
      fetchImpl: async () => fakeResponse({ status: 429, body: {}, retryAfter: '15' })
    }),
    /rate limit reached.*15 seconds/i
  );
});

test('rejects invalid keys before making a network request', async () => {
  let called = false;
  await assert.rejects(
    requestGroqReview('sk-openai-key-is-not-a-groq-key', SUMMARY, '', {
      fetchImpl: async () => { called = true; return fakeResponse(); }
    }),
    /Groq API key/ 
  );
  assert.equal(called, false);
});

test('converts network failures into a readable error', async () => {
  await assert.rejects(
    requestGroqReview(API_KEY, SUMMARY, '', {
      fetchImpl: async () => { throw new TypeError('fetch failed'); }
    }),
    /Could not reach Groq/
  );
});

test('rejects empty successful responses', async () => {
  await assert.rejects(
    requestGroqReview(API_KEY, SUMMARY, '', {
      fetchImpl: async () => fakeResponse({ body: { choices: [{ message: { content: '' } }] } })
    }),
    /empty review/
  );
});

test('times out a stalled Groq request', async () => {
  await assert.rejects(
    requestGroqReview(API_KEY, SUMMARY, '', {
      timeoutMs: 5,
      fetchImpl: async (_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      })
    }),
    /Groq review timed out/
  );
});

test('previous matches are included in the prompt only when supplied', () => {
  const without = buildGroqRequestBody({ champion: 'Ahri' }, 'n');
  assert.doesNotMatch(without.messages[1].content, /PREVIOUS MATCHES/);
  const withPrev = buildGroqRequestBody({ champion: 'Ahri' }, 'n', [{ champion: 'Lux', csAt10: 70 }]);
  assert.match(withPrev.messages[1].content, /PREVIOUS MATCHES \(newest first\)/);
  assert.match(withPrev.messages[1].content, /"csAt10":70/);
});

test('review style changes only the tone line and unknown styles fall back to balanced', () => {
  const { REVIEW_STYLES, normalizeReviewStyle } = require('./groq-client');
  const system = (style) => buildGroqRequestBody({ champion: 'Ahri' }, '', [], style).messages[0].content;
  assert.equal(system('balanced'), system(undefined));
  assert.equal(system('nonsense'), system('balanced'));
  assert.ok(system('blunt').includes(REVIEW_STYLES.blunt));
  assert.ok(system('supportive').includes(REVIEW_STYLES.supportive));
  assert.ok(system('blunt').startsWith(system('balanced')));
  assert.equal(normalizeReviewStyle('__proto__'), 'balanced');
  assert.equal(normalizeReviewStyle('toString'), 'balanced');
});

test('review model can be switched between the supported Groq models only', () => {
  const { GROQ_MODELS, normalizeModel } = require('./groq-client');
  assert.deepEqual(GROQ_MODELS, ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']);
  assert.equal(buildGroqRequestBody({}, '', [], 'balanced', 'openai/gpt-oss-120b').model, 'openai/gpt-oss-120b');
  assert.equal(buildGroqRequestBody({}, '', [], 'balanced', 'gpt-4').model, GROQ_MODEL);
  assert.equal(buildGroqRequestBody({}).model, GROQ_MODEL);
  assert.equal(normalizeModel(undefined), GROQ_MODEL);
});

test('trend request uses only compact match lines and the shared settings', () => {
  const { buildTrendRequestBody, requestTrendReview } = require('./groq-client');
  const lines = [{ champion: 'Ahri', csAt10: 70 }, { champion: 'Lux', csAt10: 64 }];
  const body = buildTrendRequestBody(lines, 'blunt', 'openai/gpt-oss-120b');
  assert.equal(body.model, 'openai/gpt-oss-120b');
  assert.equal(body.reasoning_effort, 'low');
  assert.match(body.messages[0].content, /Patterns, Limits, Next practice focus/);
  assert.match(body.messages[0].content, /Tone: blunt/);
  assert.match(body.messages[1].content, /"csAt10":64/);
  assert.equal(typeof requestTrendReview, 'function');
});

test('requestTrendReview posts to Groq and returns the text', async () => {
  const { requestTrendReview } = require('./groq-client');
  let sent;
  const fetchImpl = async (_url, init) => {
    sent = JSON.parse(init.body);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ choices: [{ message: { content: ' Patterns ok ' } }] }) };
  };
  const text = await requestTrendReview('gsk_' + 'a'.repeat(30), [{ champion: 'Ahri' }], { fetchImpl });
  assert.equal(text, 'Patterns ok');
  assert.match(sent.messages[1].content, /RECENT MATCHES/);
});

test('review language adds one prompt line, keeps English headings, and falls back to English', () => {
  const { REVIEW_LANGUAGES, normalizeReviewLanguage, buildTrendRequestBody } = require('./groq-client');
  const system = (language) => buildGroqRequestBody({}, '', [], 'balanced', undefined, language).messages[0].content;
  assert.equal(system('en'), system(undefined));
  assert.equal(system('klingon'), system('en'));
  assert.match(system('vi'), /Write the review in Vietnamese/);
  assert.match(system('vi'), /headings exactly as given in English/);
  assert.equal(normalizeReviewLanguage('toString'), 'en');
  assert.equal(Object.keys(REVIEW_LANGUAGES).length, 8);
  assert.match(buildTrendRequestBody([], 'balanced', undefined, 'ko').messages[0].content, /Korean/);
  assert.doesNotMatch(buildTrendRequestBody([], 'balanced').messages[0].content, /Write the review in/);
});
