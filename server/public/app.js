'use strict';

const $ = (id) => document.getElementById(id);
const PROGRESS_ROWS_SHOWN = 15;
const TOKEN_KEY = 'league-coach-token';

let token = '';
let matches = [];
let settings = { style: 'balanced', model: 'openai/gpt-oss-20b', language: 'en' };
let hasGroqKey = false;
let selectedId = null;
let busy = false;

function readStoredToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

function storeToken(value) {
  try {
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage can be blocked; the token then lasts for this tab only.
  }
}

function showNotice(message, isError = false) {
  $('notice').hidden = !message;
  $('notice').textContent = message || '';
  $('notice').classList.toggle('error', Boolean(isError));
}

async function api(method, path, body) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new Error('Could not reach the web service. If it was asleep, wait a minute and try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    signOut('That token was not accepted. Sign in again.');
    throw new Error(data.error || 'Unauthorized.');
  }
  if (!response.ok) throw new Error(data.error || `Request failed (HTTP ${response.status}).`);
  return data;
}

function signOut(message) {
  token = '';
  storeToken('');
  matches = [];
  $('app').hidden = true;
  $('login').hidden = false;
  $('sign-out').hidden = true;
  showNotice(message || '', Boolean(message));
}

function updateControls() {
  const selected = matches.find((match) => match.id === selectedId);
  const complete = matches.filter((match) => match.endReason !== 'connection_lost_unconfirmed').length;
  $('review-notes').disabled = !selected || busy;
  $('analyze-button').disabled = !selected || busy || !hasGroqKey;
  $('delete-match').disabled = !selected || busy;
  $('focus-rating').disabled = busy;
  $('trend-button').disabled = busy || !hasGroqKey || complete < 3;
  $('key-status').textContent = hasGroqKey
    ? 'AI reviews use the GROQ_API_KEY set on the web service.'
    : 'No GROQ_API_KEY is set on the web service, so AI reviews are off.';
}

function renderProgress() {
  const select = $('progress-champion');
  const chosen = select.value;
  const names = championOptions(matches);
  select.replaceChildren(new Option('All champions', ''));
  for (const name of names) select.appendChild(new Option(name, name));
  select.value = names.includes(chosen) ? chosen : '';

  const { rows, averages } = summarizeProgress(filterByChampion(matches, select.value));
  const dash = (value) => (value === null || value === undefined ? '–' : String(value));
  const body = $('progress-body');
  body.replaceChildren();
  for (const row of rows.slice(0, PROGRESS_ROWS_SHOWN)) {
    const tr = document.createElement('tr');
    const label = `${row.champion}${row.result ? ` ${row.result[0]}` : ''}${row.partial ? ' (partial)' : ''}`;
    for (const text of [label, dash(row.cs10), dash(row.cs15), dash(row.deaths), dash(row.vision)]) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
  $('progress-table').hidden = rows.length === 0;
  $('progress-empty').hidden = rows.length > 0;
  $('progress-note').hidden = rows.length === 0;
  $('progress-note').textContent = `Average (complete matches): CS@10 ${dash(averages.cs10)} · CS@15 ${dash(averages.cs15)} · deaths ${dash(averages.deaths)} · vision/min ${dash(averages.vision)}${averages.record ? ` · ${averages.record}` : ''}${averages.focus ? ` · focus followed: ${averages.focus}` : ''}.${rows.length > PROGRESS_ROWS_SHOWN ? ` Showing the latest ${PROGRESS_ROWS_SHOWN} of ${rows.length}; averages use all.` : ''}`;
}

function matchLabel(match) {
  const date = new Date(match.endedAt || match.startedAt || Date.now());
  const dateText = Number.isNaN(date.getTime()) ? 'Saved match' : date.toLocaleString();
  return `${dateText} · ${match.champion}${match.result ? ` · ${match.result}` : ''} · ${match.duration}${match.endReason === 'connection_lost_unconfirmed' ? ' · partial' : ''}${match.review ? ' · reviewed' : ''}`;
}

function renderMatches() {
  const select = $('match-history');
  select.replaceChildren();
  if (matches.length === 0) select.appendChild(new Option('No saved matches', ''));
  for (const match of matches) select.appendChild(new Option(matchLabel(match), match.id));
  if (!matches.some((match) => match.id === selectedId)) selectedId = matches[0]?.id || null;
  select.value = selectedId || '';
  select.disabled = matches.length === 0;
  renderMatch();
}

function renderMatch() {
  const match = matches.find((entry) => entry.id === selectedId);
  $('match-card').hidden = !match;
  $('review-output').hidden = !match || !match.review;
  if (!match) {
    $('review-notes').value = '';
    updateControls();
    return;
  }
  $('review-champion').textContent = `${match.champion} · ${match.position}`;
  $('review-meta').textContent = `${match.result ? `${match.result} · ` : ''}${match.duration} · ${match.sampleCount} snapshots · ${match.gameMode}`;
  $('review-kda').textContent = match.last.kda;
  $('review-cs').textContent = `${match.last.cs} (${match.last.csPerMinute}/min)`;
  $('review-gold').textContent = Number(match.last.gold).toLocaleString();
  const parts = [
    match.csAt10 != null ? `CS@10 ${match.csAt10}` : null,
    match.csAt15 != null ? `CS@15 ${match.csAt15}` : null,
    match.visionScore != null ? `Vision ${match.visionScore}` : null,
    match.deathTimes?.length ? `Deaths seen at ${match.deathTimes.join(', ')}` : null
  ].filter(Boolean);
  $('review-stat-note').textContent = parts.join(' · ') || `${match.csGained} CS gained · ${match.deathsAdded} deaths recorded`;
  $('focus-rating-wrap').hidden = !match.focus;
  $('focus-rating-label').textContent = match.focus ? `You set: “${match.focus}” — did you follow it?` : 'Did you follow your focus?';
  $('focus-rating').value = match.focusFollowed || '';
  if (document.activeElement !== $('review-notes')) $('review-notes').value = match.notes || '';
  $('review-output').textContent = match.review || '';
  updateControls();
}

function replaceMatch(updated) {
  const index = matches.findIndex((match) => match.id === updated.id);
  if (index >= 0) matches[index] = updated;
}

function showSettings() {
  $('review-language').value = settings.language;
  $('review-model').value = settings.model;
  $('review-style').value = settings.style;
}

async function loadState() {
  const state = await api('GET', '/api/state');
  matches = state.matches;
  settings = state.settings;
  hasGroqKey = state.hasGroqKey;
  showSettings();
  renderProgress();
  renderMatches();
}

async function signIn(value) {
  token = value.trim();
  if (!token) {
    showNotice('Paste your access token first.', true);
    return;
  }
  try {
    await loadState();
    storeToken(token);
    $('login').hidden = true;
    $('app').hidden = false;
    $('sign-out').hidden = false;
    showNotice('');
  } catch (error) {
    if ($('app').hidden) showNotice(error.message, true);
  }
}

async function runBusy(task, successMessage) {
  if (busy) return;
  busy = true;
  updateControls();
  try {
    await task();
    if (successMessage) showNotice(successMessage);
  } catch (error) {
    showNotice(error.message, true);
  } finally {
    busy = false;
    updateControls();
  }
}

$('sign-in').addEventListener('click', () => signIn($('token').value));
$('token').addEventListener('keydown', (event) => { if (event.key === 'Enter') signIn($('token').value); });
$('sign-out').addEventListener('click', () => signOut('Signed out.'));
$('progress-champion').addEventListener('change', renderProgress);
$('match-history').addEventListener('change', () => { selectedId = $('match-history').value || null; renderMatch(); });

$('review-notes').addEventListener('blur', () => {
  const id = selectedId;
  if (!id || busy) return;
  api('PUT', `/api/matches/${encodeURIComponent(id)}/notes`, { notes: $('review-notes').value })
    .then((data) => replaceMatch(data.match))
    .catch((error) => showNotice(error.message, true));
});

$('focus-rating').addEventListener('change', () => {
  const id = selectedId;
  if (!id) return;
  api('PUT', `/api/matches/${encodeURIComponent(id)}/focus-rating`, { rating: $('focus-rating').value })
    .then((data) => { replaceMatch(data.match); renderProgress(); })
    .catch((error) => showNotice(error.message, true));
});

$('analyze-button').addEventListener('click', () => {
  const id = selectedId;
  if (!id) return;
  runBusy(async () => {
    await api('PUT', `/api/matches/${encodeURIComponent(id)}/notes`, { notes: $('review-notes').value });
    showNotice('Generating a retrospective review…');
    const data = await api('POST', `/api/matches/${encodeURIComponent(id)}/review`);
    replaceMatch(data.match);
    renderMatches();
  }, 'Review saved.');
});

$('trend-button').addEventListener('click', () => {
  runBusy(async () => {
    showNotice('Reviewing your recent matches…');
    const data = await api('POST', '/api/trend-review');
    $('trend-output').textContent = data.review;
    $('trend-output').hidden = false;
  }, 'Done. This review is not saved.');
});

$('delete-match').addEventListener('click', () => {
  const id = selectedId;
  if (!id || !window.confirm('Delete this saved match from the web service?')) return;
  runBusy(async () => {
    await api('DELETE', `/api/matches/${encodeURIComponent(id)}`);
    matches = matches.filter((match) => match.id !== id);
    renderProgress();
    renderMatches();
  }, 'Match deleted.');
});

for (const id of ['review-language', 'review-model', 'review-style']) {
  $(id).addEventListener('change', () => {
    api('PUT', '/api/settings', {
      language: $('review-language').value,
      model: $('review-model').value,
      style: $('review-style').value
    }).then((data) => { settings = data.settings; showSettings(); })
      .catch((error) => showNotice(error.message, true));
  });
}

(async function start() {
  const stored = readStoredToken();
  if (stored) {
    $('token').value = stored;
    await signIn(stored);
  }
})();
