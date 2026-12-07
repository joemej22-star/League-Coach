'use strict';

const $ = (id) => document.getElementById(id);
let latestState = null;
let matchHistory = [];
let selectedMatch = null;
let selectedMatchId = null;
let polling = false;
let busy = false;
let hasApiKey = false;
let matchPending = false;
let lastStateReceivedAt = 0;
let notesSavePromise = Promise.resolve();

function setConnection(online, message) {
  $('connection').textContent = message;
  $('connection').classList.toggle('online', online);
  $('connection').classList.toggle('offline', !online);
}

function updateControls() {
  const canAnalyze = Boolean(selectedMatch && hasApiKey && !busy && !latestState && !matchPending);
  $('review-notes').disabled = !selectedMatch || busy;
  $('analyze-button').disabled = !canAnalyze;
  $('delete-history').disabled = busy || matchHistory.length === 0;
  $('match-history').disabled = matchHistory.length === 0;
  $('analyze-status').textContent = busy
    ? 'REVIEWING…'
    : latestState
      ? 'LIVE MATCH · REVIEW LOCKED'
      : matchPending
        ? 'WAITING TO CONFIRM MATCH END'
        : selectedMatch
          ? (selectedMatch.endReason === 'connection_lost_unconfirmed' ? 'SAVED · CAPTURE MAY BE INCOMPLETE' : 'REVIEW AVAILABLE')
          : 'NO COMPLETED MATCH';
  $('api-status').textContent = hasApiKey ? 'GROQ READY' : 'GROQ KEY MISSING';
  $('api-status').classList.toggle('ready', hasApiKey);
}

function renderItems(items) {
  const container = $('items');
  container.replaceChildren();
  if (!items?.length) {
    container.textContent = 'No items detected';
    return;
  }
  for (const item of items) {
    const tag = document.createElement('span');
    tag.className = 'item';
    tag.textContent = item.count > 1 ? `${item.name} ×${item.count}` : item.name;
    container.appendChild(tag);
  }
}

function renderState(state) {
  latestState = state;
  lastStateReceivedAt = Date.now();
  $('champion').textContent = state.champion;
  $('summoner').textContent = `${state.summoner} · ${state.gameMode}`;
  $('position').textContent = state.position;
  $('game-clock').textContent = state.gameTime;
  $('level').textContent = state.level || '--';
  $('gold').textContent = Number(state.gold).toLocaleString();
  $('kda').textContent = `${state.kills} / ${state.deaths} / ${state.assists}`;
  $('cs').textContent = `${state.cs} (${state.csPerMinute}/min)`;
  $('health-text').textContent = `${state.health.toLocaleString()} / ${state.maxHealth.toLocaleString()}`;
  $('health-fill').style.width = `${Math.max(0, Math.min(100, Number(state.healthPercent) || 0))}%`;
  renderItems(state.items);
  $('live-card').hidden = false;
  $('empty-state').hidden = true;
  setConnection(true, 'LIVE PLAYER STATS');
  updateControls();
}

function clearLiveState(message = 'Waiting for League…') {
  latestState = null;
  $('live-card').hidden = true;
  $('empty-state').hidden = false;
  $('empty-state').textContent = message;
  $('game-clock').textContent = '--:--';
  setConnection(false, message.toUpperCase());
  updateControls();
}

function getMatchLabel(match) {
  const date = new Date(match.endedAt || match.startedAt || Date.now());
  const dateText = Number.isNaN(date.getTime()) ? 'Saved match' : date.toLocaleString();
  const captureNote = match.endReason === 'connection_lost_unconfirmed' ? ' · partial' : '';
  const result = match.result ? ` · ${match.result}` : '';
  return `${dateText} · ${match.champion}${result} · ${match.duration}${captureNote}`;
}

function renderHistory(history, preferredId = selectedMatchId) {
  matchHistory = Array.isArray(history) ? history : [];
  const select = $('match-history');
  const previousId = preferredId && matchHistory.some((match) => match.id === preferredId)
    ? preferredId
    : matchHistory[0]?.id || null;

  select.replaceChildren();
  if (matchHistory.length === 0) {
    const emptyOption = document.createElement('option');
    emptyOption.value = '';
    emptyOption.textContent = 'No saved matches';
    select.appendChild(emptyOption);
  }
  for (const match of matchHistory) {
    const option = document.createElement('option');
    option.value = match.id;
    option.textContent = getMatchLabel(match);
    select.appendChild(option);
  }

  selectedMatchId = previousId;
  if (selectedMatchId) {
    select.value = selectedMatchId;
    selectedMatch = matchHistory.find((match) => match.id === selectedMatchId) || null;
  } else {
    selectedMatch = null;
  }
  renderMatch(selectedMatch);
}

function renderMatch(match) {
  selectedMatch = match || null;
  selectedMatchId = selectedMatch?.id || null;
  if (!selectedMatch) {
    $('match-card').hidden = true;
    $('no-review').hidden = false;
    $('review-notes').value = '';
    $('notes-count').textContent = '0/900';
    $('review-output').hidden = true;
  } else {
    $('match-card').hidden = false;
    $('no-review').hidden = true;
    $('review-champion').textContent = `${selectedMatch.champion} · ${selectedMatch.position}`;
    $('review-meta').textContent = `${selectedMatch.result ? `${selectedMatch.result} · ` : ''}${selectedMatch.duration} · ${selectedMatch.sampleCount} snapshots · ${selectedMatch.gameMode}`;
    $('review-kda').textContent = selectedMatch.last.kda;
    $('review-cs').textContent = `${selectedMatch.last.cs} (${selectedMatch.last.csPerMinute}/min)`;
    $('review-gold').textContent = Number(selectedMatch.last.gold).toLocaleString();
    const captureNote = selectedMatch.endReason === 'connection_lost_unconfirmed'
      ? ' · capture may be incomplete'
      : '';
    const benchmarks = [
      selectedMatch.csAt10 != null ? `CS@10 ${selectedMatch.csAt10}` : null,
      selectedMatch.csAt15 != null ? `CS@15 ${selectedMatch.csAt15}` : null,
      selectedMatch.visionScore != null ? `Vision ${selectedMatch.visionScore}` : null,
      selectedMatch.deathTimes?.length ? `Deaths seen at ${selectedMatch.deathTimes.join(', ')}` : null
    ].filter(Boolean).join(' · ');
    $('review-stat-note').textContent = `${benchmarks || `${selectedMatch.csGained} CS gained · ${selectedMatch.deathsAdded} deaths recorded`}${captureNote}`;
    $('review-notes').value = selectedMatch.notes || '';
    $('notes-count').textContent = `${$('review-notes').value.length}/900`;
    if (selectedMatch.review) showReview(selectedMatch.review);
    else $('review-output').hidden = true;
  }
  updateControls();
}

function showReview(review) {
  $('review-output').hidden = false;
  $('review-output').textContent = review;
}

function showNotice(message, isError = false) {
  $('notice').hidden = !message;
  $('notice').textContent = message || '';
  $('notice').classList.toggle('error', Boolean(isError));
}

function setKeyStatus(saved) {
  hasApiKey = Boolean(saved);
  updateControls();
}

async function refreshKeyStatus() {
  const result = await window.coach.getKeyStatus();
  setKeyStatus(result.ok && result.saved);
}

async function refreshMatchHistory(preferredId = selectedMatchId) {
  const result = await window.coach.getMatchHistory();
  if (!result.ok) throw new Error(result.error || 'Could not load saved matches.');
  renderHistory(result.history, preferredId);
}

async function pollGame() {
  if (polling) return;
  polling = true;
  try {
    const result = await window.coach.getGameState();
    if (!result.ok) throw new Error(result.error || 'Could not read League game data.');

    if (result.connected && result.state) {
      matchPending = false;
      renderState(result.state);
      showNotice('Live mode displays your own stats only. AI review is locked until the match ends.');
    } else {
      matchPending = Boolean(result.pendingReview);
      clearLiveState(result.pendingReview
        ? 'League connection lost. Waiting up to 60 seconds before saving an incomplete capture.'
        : (result.message || 'Waiting for League…'));
      if (!matchPending && result.review) {
        await refreshMatchHistory(result.review.id);
        showNotice(result.review.endReason === 'connection_lost_unconfirmed'
          ? 'Match data saved, but the capture may be incomplete. Review it with that limitation in mind.'
          : 'Match saved. You can review this match.');
      } else if (matchPending) {
        showNotice('League disconnected. Waiting to confirm whether the match ended.');
      } else {
        showNotice('Start a League match to begin recording your own stats.');
      }
    }
  } catch (error) {
    clearLiveState(error.message || 'Waiting for League…');
    showNotice(error.message || 'Could not read League game data.', true);
  } finally {
    polling = false;
  }
}

async function analyzeMatch() {
  if (busy || !selectedMatch || !hasApiKey || latestState || matchPending) return;
  busy = true;
  $('analyze-button').textContent = 'REVIEWING…';
  $('review-output').hidden = true;
  showNotice('Generating a retrospective review…');
  updateControls();
  try {
    await notesSavePromise;
    const result = await window.coach.analyzeLastMatch({
      matchId: selectedMatch.id,
      notes: $('review-notes').value
    });
    if (!result.ok) throw new Error(result.error || 'Could not analyze the match.');
    await refreshMatchHistory(result.match?.id || selectedMatch.id);
    showReview(result.review);
    showNotice('Review saved.');
  } catch (error) {
    showNotice(error.message || 'Could not generate the review.', true);
  } finally {
    busy = false;
    $('analyze-button').textContent = 'ANALYZE SELECTED MATCH';
    updateControls();
  }
}

$('match-history').addEventListener('change', () => {
  const match = matchHistory.find((entry) => entry.id === $('match-history').value);
  renderMatch(match || null);
});

$('review-notes').addEventListener('input', () => {
  $('notes-count').textContent = `${$('review-notes').value.length}/900`;
});

$('review-notes').addEventListener('blur', () => {
  if (!selectedMatchId || busy) return;
  const matchId = selectedMatchId;
  const notes = $('review-notes').value;
  notesSavePromise = notesSavePromise.catch(() => {}).then(async () => {
    const result = await window.coach.saveMatchNotes({ matchId, notes });
    if (!result.ok) showNotice(result.error || 'Could not save match notes.', true);
    else {
      const index = matchHistory.findIndex((match) => match.id === matchId);
      if (index >= 0) matchHistory[index] = result.match;
    }
  });
});

$('analyze-button').addEventListener('click', analyzeMatch);

$('delete-history').addEventListener('click', async () => {
  if (busy || matchHistory.length === 0) return;
  await notesSavePromise;
  const result = await window.coach.deleteMatchHistory();
  if (!result.ok) {
    showNotice(result.error || 'Could not delete saved match data.', true);
    return;
  }
  renderHistory([], null);
  showNotice('Saved match data deleted.');
});

$('save-key').addEventListener('click', async () => {
  const key = $('api-key').value.trim();
  if (!key) {
    $('key-message').textContent = 'Paste your Groq API key first.';
    return;
  }
  $('save-key').disabled = true;
  $('key-message').textContent = 'Saving…';
  try {
    const result = await window.coach.saveKey(key);
    if (!result.ok) throw new Error(result.error || 'Could not save the API key.');
    $('api-key').value = '';
    $('key-message').textContent = 'Groq API key saved on this PC.';
    await refreshKeyStatus();
  } catch (error) {
    $('key-message').textContent = error.message || 'Could not save API key.';
  } finally {
    $('save-key').disabled = false;
  }
});

$('remove-key').addEventListener('click', async () => {
  const result = await window.coach.removeKey();
  if (!result.ok) {
    $('key-message').textContent = result.error || 'Could not remove API key.';
    return;
  }
  setKeyStatus(false);
  $('key-message').textContent = 'API key removed.';
});

$('minimize').addEventListener('click', () => window.coach.minimize());
$('hide').addEventListener('click', () => window.coach.hide());

(async function start() {
  try {
    await refreshKeyStatus();
    await refreshMatchHistory();
  } catch (error) {
    setKeyStatus(false);
    showNotice(error.message || 'Could not load saved app data.', true);
  }
  await pollGame();
  window.setInterval(pollGame, 2500);
  window.setInterval(() => {
    if (!lastStateReceivedAt || !latestState) {
      $('updated-at').textContent = 'No live data';
      return;
    }
    const seconds = Math.max(0, Math.floor((Date.now() - lastStateReceivedAt) / 1000));
    $('updated-at').textContent = `Updated ${seconds}s ago`;
  }, 1000);
})();
