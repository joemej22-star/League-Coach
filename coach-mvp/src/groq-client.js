'use strict';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL = 'openai/gpt-oss-20b';
const GROQ_MODELS = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'];

function normalizeModel(value) {
  return GROQ_MODELS.includes(value) ? value : GROQ_MODEL;
}
const GROQ_REQUEST_TIMEOUT_MS = 30000;
const MAX_REVIEW_WORDS = 180;

const REVIEW_INSTRUCTIONS = [
  'You are a concise post-game League of Legends training reviewer. The match is over.',
  'Use only the supplied player-owned statistics and the player notes.',
  'Do not provide live-match calls, enemy tracking, cooldown tracking, hidden information, or claims about events that are not recorded.',
  'Do not claim to know why a death happened or why gold or CS changed; sampled statistics cannot establish causes.',
  'Treat the timeline as sparse 30-second snapshots, not a replay. Explicitly acknowledge when there is not enough evidence.',
  'If the session end reason is connection_lost_unconfirmed, clearly say the capture may be incomplete and do not assume the match itself ended normally.',
  'Give retrospective observations that help the player learn for a future match, not actions for the completed match.',
  `Keep the entire review under ${MAX_REVIEW_WORDS} words. Use exactly these headings: Numbers, Limits, Next practice focus.`,
  'If the match result is present, mention it once; do not guess why it was won or lost.',
  'Use the benchmark fields (csAt10, csAt15, deathTimes, visionScore, visionPerMinute, peakUnspentGold, highGoldSnapshots) when present. Gold values are unspent gold at a snapshot; high gold can be a deliberate back timing, so do not call it a mistake. Deaths are only known to fall inside a 30-second window.',
  'If the summary has a non-empty focus, it is what the player chose to work on in this match. Say whether the recorded numbers show progress, no progress, or not enough evidence on it, without claiming causes. If focusFollowed is set, it is the player\'s own rating (yes, partly or no) of whether they followed it; treat it as their report, not a verified fact.',
  'PREVIOUS MATCHES, if supplied, are context only. Mention a pattern only if it clearly shows in the numbers across games; never invent one.',
  'Be specific, direct, and constructive. Avoid generic praise or insults.'
].join(' ');

// Tone only. The factual rules in REVIEW_INSTRUCTIONS apply to every style.
const REVIEW_STYLES = {
  balanced: '',
  blunt: 'Tone: blunt and brief. State problems plainly in short sentences. No softening, no sarcasm, no insults.',
  supportive: 'Tone: calm and encouraging. Mention what the numbers show went well only when there is evidence, then one improvement. Never praise without evidence.'
};
const DEFAULT_REVIEW_STYLE = 'balanced';

// Codes are stored; the English names go into the prompt.
const REVIEW_LANGUAGES = {
  en: 'English',
  zh: 'Simplified Chinese',
  es: 'Spanish',
  pt: 'Brazilian Portuguese',
  vi: 'Vietnamese',
  id: 'Indonesian',
  fil: 'Filipino',
  ko: 'Korean'
};
const DEFAULT_REVIEW_LANGUAGE = 'en';

function normalizeReviewLanguage(value) {
  return Object.prototype.hasOwnProperty.call(REVIEW_LANGUAGES, value) ? value : DEFAULT_REVIEW_LANGUAGE;
}

function languageLine(value) {
  const code = normalizeReviewLanguage(value);
  if (code === DEFAULT_REVIEW_LANGUAGE) return '';
  return `Write the review in ${REVIEW_LANGUAGES[code]}, but keep the section headings exactly as given in English and keep stat names and numbers unchanged.`;
}

function normalizeReviewStyle(value) {
  return Object.prototype.hasOwnProperty.call(REVIEW_STYLES, value) ? value : DEFAULT_REVIEW_STYLE;
}

function isValidGroqApiKey(value) {
  const key = String(value || '').trim();
  return key.startsWith('gsk_') && key.length >= 24;
}

function buildGroqRequestBody(summary, notes = '', previous = [], style = DEFAULT_REVIEW_STYLE, model = GROQ_MODEL, language = DEFAULT_REVIEW_LANGUAGE) {
  return {
    model: normalizeModel(model),
    messages: [
      { role: 'system', content: [REVIEW_INSTRUCTIONS, REVIEW_STYLES[normalizeReviewStyle(style)], languageLine(language)].filter(Boolean).join(' ') },
      {
        role: 'user',
        content: [
          `COMPLETED MATCH DATA:\n${JSON.stringify(summary)}`,
          Array.isArray(previous) && previous.length
            ? `PREVIOUS MATCHES (newest first):\n${JSON.stringify(previous)}`
            : null,
          `PLAYER NOTES:\n${String(notes || '').trim() || 'No notes supplied.'}`
        ].filter(Boolean).join('\n\n')
      }
    ],
    // gpt-oss is a reasoning model: reasoning tokens share this budget, so keep
    // effort low and the limit generous or the visible review can come back empty.
    reasoning_effort: 'low',
    max_completion_tokens: 2000,
    stream: false
  };
}

function extractGroqResponseText(body) {
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .filter((part) => part && (part.type === 'text' || typeof part.text === 'string'))
      .map((part) => String(part.text || ''))
      .join('\n')
      .trim();
  }
  return '';
}

function getGroqErrorMessage(status, body, retryAfter) {
  const detail = String(body?.error?.message || body?.message || '').trim().slice(0, 300);

  if (status === 401) return 'Groq rejected the API key. Check that the key is correct and active.';
  if (status === 403) return 'Groq denied access. Check your account and access to the selected model.';
  if (status === 404) return 'Groq could not find the selected model or endpoint. Check for model changes.';
  if (status === 429) {
    const wait = String(retryAfter || '').trim();
    return wait
      ? `Groq rate limit reached. Try again in ${wait} seconds.`
      : 'Groq rate limit reached. Wait a little, then try again. Free plans have usage limits.';
  }
  if (status >= 500) return 'Groq is temporarily unavailable. Try again shortly.';
  if (status === 400) return detail
    ? `Groq rejected the review request: ${detail}`
    : 'Groq rejected the review request. Check the model and request settings.';
  return detail || `Groq request failed (HTTP ${status}).`;
}

const TREND_INSTRUCTIONS = [
  'You are a concise League of Legends training reviewer. The matches are over.',
  'Use only the supplied per-match statistics from the player\'s most recent matches, newest first.',
  'Only name a pattern that clearly repeats in at least 3 of the matches (for example CS@10, deaths, vision per minute, results). If nothing clearly repeats, say so.',
  'Do not claim why anything happened, do not give live-match advice, and do not mention enemies or hidden information.',
  `Keep the entire review under ${MAX_REVIEW_WORDS} words. Use exactly these headings: Patterns, Limits, Next practice focus.`,
  'Be specific, direct, and constructive. Avoid generic praise or insults.'
].join(' ');

function buildTrendRequestBody(lines, style = DEFAULT_REVIEW_STYLE, model = GROQ_MODEL, language = DEFAULT_REVIEW_LANGUAGE) {
  return {
    model: normalizeModel(model),
    messages: [
      { role: 'system', content: [TREND_INSTRUCTIONS, REVIEW_STYLES[normalizeReviewStyle(style)], languageLine(language)].filter(Boolean).join(' ') },
      { role: 'user', content: `RECENT MATCHES (newest first):\n${JSON.stringify(lines)}` }
    ],
    reasoning_effort: 'low',
    max_completion_tokens: 2000,
    stream: false
  };
}

async function postToGroq(apiKey, requestBody, options = {}) {
  if (!isValidGroqApiKey(apiKey)) {
    throw new Error('Add a valid Groq API key first. It should begin with gsk_.');
  }

  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : GROQ_REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let response;
    try {
      response = await fetchImpl(GROQ_API_URL, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${String(apiKey).trim()}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(requestBody)
      });
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      throw new Error('Could not reach Groq. Check your internet connection.');
    }

    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(getGroqErrorMessage(
        response.status,
        body,
        response.headers?.get?.('retry-after')
      ));
    }

    const review = extractGroqResponseText(body);
    if (!review) throw new Error('Groq returned an empty review. Try again.');
    return review;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('The Groq review timed out. Try again.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function requestGroqReview(apiKey, summary, notes = '', options = {}) {
  return postToGroq(
    apiKey,
    buildGroqRequestBody(summary, notes, options.previous, options.style, options.model, options.language),
    options
  );
}

function requestTrendReview(apiKey, lines, options = {}) {
  return postToGroq(apiKey, buildTrendRequestBody(lines, options.style, options.model, options.language), options);
}

module.exports = {
  GROQ_API_URL,
  GROQ_MODEL,
  GROQ_MODELS,
  GROQ_REQUEST_TIMEOUT_MS,
  REVIEW_LANGUAGES,
  REVIEW_STYLES,
  buildGroqRequestBody,
  buildTrendRequestBody,
  extractGroqResponseText,
  getGroqErrorMessage,
  isValidGroqApiKey,
  normalizeModel,
  normalizeReviewLanguage,
  normalizeReviewStyle,
  requestGroqReview,
  requestTrendReview
};
