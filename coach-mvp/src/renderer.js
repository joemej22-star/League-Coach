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
let lastLatestKey = '';
let lastFields = null;
let appVersion = '';

function setConnection(online, message) {
  $('connection').textContent = message;
  $('connection').classList.toggle('online', online);
  $('connection').classList.toggle('offline', !online);
}

function updateControls() {
  const canAnalyze = Boolean(selectedMatch && hasApiKey && !busy && !latestState && !matchPending);
  $('review-notes').disabled = !selectedMatch || busy;
  $('analyze-button').disabled = !canAnalyze;
  $('export-matches').disabled = busy || matchHistory.length === 0;
  $('focus-rating').disabled = busy;
  $('delete-match').disabled = busy || !selectedMatch;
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
  const completeMatches = matchHistory.filter((match) => match.endReason !== 'connection_lost_unconfirmed').length;
  $('trend-button').disabled = !(hasApiKey && !busy && !latestState && !matchPending && completeMatches >= 3);
  $('copy-review').hidden = $('review-output').hidden;
  $('use-focus').hidden = $('review-output').hidden || !extractFocus($('review-output').textContent);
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

function renderDiagnostics() {
  const seconds = lastStateReceivedAt ? Math.max(0, Math.floor((Date.now() - lastStateReceivedAt) / 1000)) : 0;
  const text = formatDiagnostics({
    version: appVersion,
    connected: Boolean(latestState),
    secondsAgo: seconds,
    fields: lastFields,
    history: matchHistory
  });
  // Only touch the text when it changed, so selecting it to copy is not interrupted.
  if ($('diag-output').textContent !== text) $('diag-output').textContent = text;
}

function renderNudges(nudges) {
  const container = $('nudges');
  container.replaceChildren();
  const list = Array.isArray(nudges) ? nudges : [];
  for (const text of list) {
    const line = document.createElement('div');
    line.textContent = text;
    container.appendChild(line);
  }
  container.hidden = list.length === 0;
}

function renderLiveFocus(focus) {
  const element = $('live-focus');
  element.textContent = focus ? `YOUR FOCUS: ${focus}` : '';
  element.hidden = !focus;
}

function clearLiveState(message = 'Waiting for League…') {
  latestState = null;
  lastFields = null;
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
  const reviewed = match.review ? ' · reviewed' : '';
  return `${dateText} · ${match.champion}${result} · ${match.duration}${captureNote}${reviewed}`;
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
  renderProgress(matchHistory);
}

const PROGRESS_ROWS_SHOWN = 15;

function renderProgress(allHistory) {
  const select = $('progress-champion');
  const chosen = select.value;
  const names = championOptions(allHistory);
  select.replaceChildren(new Option('All champions', ''));
  for (const name of names) select.appendChild(new Option(name, name));
  select.value = names.includes(chosen) ? chosen : '';
  const history = filterByChampion(allHistory, select.value);
  const { rows, averages, trend, form } = summarizeProgress(history);
  const dash = (value) => (value === null || value === undefined ? '–' : String(value));
  const body = $('progress-body');
  body.replaceChildren();
  const shownRows = rows.slice(0, PROGRESS_ROWS_SHOWN);
  for (const row of shownRows) {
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
  $('progress-note').textContent = `Average (complete${$('progress-champion').value ? ` ${$('progress-champion').value}` : ''} matches): CS@10 ${dash(averages.cs10)} · CS@15 ${dash(averages.cs15)} · deaths ${dash(averages.deaths)} · vision/min ${dash(averages.vision)}${averages.record ? ` · ${averages.record}` : ''}${averages.focus ? ` · focus followed: ${averages.focus}` : ''}. Compare trends, not single games.${rows.length > PROGRESS_ROWS_SHOWN ? ` Showing the latest ${PROGRESS_ROWS_SHOWN} of ${rows.length}; averages use all ${rows.length}.` : ''}${trend ? ` ${trend}` : ''}${form ? ` ${form}` : ''}`;
}

function renderMatch(match) {
  selectedMatch = match || null;
  selectedMatchId = selectedMatch?.id || null;
  if (!selectedMatch) {
    $('match-card').hidden = true;
    $('no-review').hidden = false;
    $('focus-rating-wrap').hidden = true;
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
      selectedMatch.peakUnspentGold >= 1500 ? `Peak gold held ${selectedMatch.peakUnspentGold.toLocaleString()} at ${selectedMatch.peakUnspentGoldTime}` : null,
      selectedMatch.visionScore != null ? `Vision ${selectedMatch.visionScore}` : null,
      selectedMatch.deathTimes?.length ? `Deaths seen at ${selectedMatch.deathTimes.join(', ')}` : null
    ].filter(Boolean).join(' · ');
    $('review-stat-note').textContent = `${benchmarks || `${selectedMatch.csGained} CS gained · ${selectedMatch.deathsAdded} deaths recorded`}${captureNote}`;
    $('focus-rating-wrap').hidden = !selectedMatch.focus;
    $('focus-rating-label').textContent = selectedMatch.focus ? `You set: “${selectedMatch.focus}” — did you follow it?` : 'Did you follow your focus?';
    $('focus-rating').value = selectedMatch.focusFollowed || '';
    // Never overwrite notes the player is typing right now.
    if (document.activeElement !== $('review-notes')) $('review-notes').value = selectedMatch.notes || '';
    $('notes-count').textContent = `${$('review-notes').value.length}/900`;
    if (selectedMatch.review) showReview(selectedMatch.review);
    else $('review-output').hidden = true;
  }
  updateControls();
}

function showReview(review) {
  $('review-output').hidden = false;
  $('review-output').textContent = review;
  $('copy-review').hidden = false;
  $('use-focus').hidden = !extractFocus(review);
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
      appVersion = result.appVersion || appVersion;
      lastFields = result.fields || null;
      renderNudges(result.nudges);
      renderLiveFocus(result.focus);
      showNotice('Live mode displays your own stats only. AI review is locked until the match ends.');
    } else {
      matchPending = Boolean(result.pendingReview);
      clearLiveState(result.pendingReview
        ? 'League connection lost. Waiting up to 60 seconds before saving an incomplete capture.'
        : (result.message || 'Waiting for League…'));
      if (!matchPending && result.review) {
        // Only refresh when the newest match or its review actually changed.
        // Refreshing on every poll reset the selected match and the notes box.
        const key = `${result.review.id}:${result.review.review ? 'r' : ''}`;
        if (key !== lastLatestKey) {
          const isNewMatch = !lastLatestKey.startsWith(`${result.review.id}:`);
          lastLatestKey = key;
          await refreshMatchHistory(isNewMatch ? result.review.id : selectedMatchId);
          showNotice(result.review.review
            ? 'Review ready.'
            : result.review.endReason === 'connection_lost_unconfirmed'
              ? 'Match data saved, but the capture may be incomplete. Review it with that limitation in mind.'
              : 'Match saved. You can review this match.');
        }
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

$('focus-input').addEventListener('change', async () => {
  const result = await window.coach.saveFocus($('focus-input').value);
  if (!result.ok) showNotice(result.error || 'Could not save your focus.', true);
  else $('focus-input').value = result.focus;
});

function readNudgeSettings() {
  return {
    gold: $('nudge-gold').checked,
    goldAt: Number($('nudge-gold-at').value),
    cs: $('nudge-cs').checked,
    deaths: $('nudge-deaths').checked
  };
}

function showNudgeSettings(settings) {
  $('nudge-gold').checked = settings.gold;
  $('nudge-gold-at').value = settings.goldAt;
  $('nudge-cs').checked = settings.cs;
  $('nudge-deaths').checked = settings.deaths;
}

$('backup-matches').addEventListener('click', async () => {
  const result = await window.coach.backupMatches();
  if (!result.ok) showNotice(result.error || 'Could not back up your data.', true);
  else if (result.done) showNotice(`Backed up ${result.count} matches.`);
});

$('restore-backup').addEventListener('click', async () => {
  if (busy) return;
  await notesSavePromise;
  const result = await window.coach.restoreBackup();
  if (!result.ok) {
    showNotice(result.error || 'Could not restore the backup.', true);
    return;
  }
  if (!result.done) return;
  await refreshMatchHistory(selectedMatchId);
  showNotice(`Restored ${result.added} new matches${result.skipped ? `; skipped ${result.skipped} already saved or unusable` : ''}.`);
});

function showSyncSettings(settings) {
  $('sync-url').value = settings.url || '';
  $('sync-token').value = '';
  $('sync-now').disabled = !settings.configured;
  $('sync-open').disabled = !settings.configured;
  $('auto-sync').disabled = !settings.configured;
  $('auto-sync').checked = Boolean(settings.configured && settings.autoSync);
  if (settings.configured && settings.lastSync) $('sync-status').textContent = settings.lastSync;
}

async function refreshSyncSettings() {
  const result = await window.coach.getSyncSettings();
  if (result.ok) showSyncSettings(result);
}

$('sync-save').addEventListener('click', async () => {
  $('sync-message').textContent = 'Saving…';
  const result = await window.coach.saveSyncSettings({ url: $('sync-url').value, token: $('sync-token').value });
  $('sync-message').textContent = result.ok ? 'Saved on this PC. Press Sync now to upload.' : (result.error || 'Could not save.');
  if (result.ok) await refreshSyncSettings();
});

$('sync-remove').addEventListener('click', async () => {
  const result = await window.coach.removeSyncSettings();
  $('sync-message').textContent = result.ok ? 'Removed.' : (result.error || 'Could not remove.');
  await refreshSyncSettings();
});

$('sync-now').addEventListener('click', async () => {
  $('sync-now').disabled = true;
  $('sync-message').textContent = 'Syncing… a sleeping service can take up to a minute.';
  try {
    const result = await window.coach.syncNow();
    $('sync-message').textContent = result.ok ? result.message : (result.error || 'Sync failed.');
  } finally {
    await refreshSyncSettings();
  }
});

$('sync-open').addEventListener('click', async () => {
  const result = await window.coach.openWebApp();
  if (!result.ok) $('sync-message').textContent = result.error || 'Could not open the web app.';
});

$('auto-sync').addEventListener('change', async () => {
  const result = await window.coach.setAutoSync($('auto-sync').checked);
  if (!result.ok) $('sync-message').textContent = result.error || 'Could not change auto-sync.';
  await refreshSyncSettings();
});

$('diag-copy').addEventListener('click', async () => {
  renderDiagnostics();
  try {
    await navigator.clipboard.writeText($('diag-output').textContent);
    showNotice('Diagnostics copied.');
  } catch {
    showNotice('Could not copy. Select the diagnostics text and copy it manually.', true);
  }
});

$('always-on-top').addEventListener('change', async () => {
  const result = await window.coach.setAlwaysOnTop($('always-on-top').checked);
  if (!result.ok) showNotice(result.error || 'Could not change the window setting.', true);
  $('always-on-top').checked = Boolean(result.ok && result.alwaysOnTop);
});

$('history-limit').addEventListener('change', async () => {
  const result = await window.coach.saveHistoryLimit($('history-limit').value);
  if (!result.ok) showNotice(result.error || 'Could not save the history size.', true);
  else $('history-limit').value = String(result.limit);
});

for (const id of ['nudge-gold', 'nudge-gold-at', 'nudge-cs', 'nudge-deaths']) {
  $(id).addEventListener('change', async () => {
    const result = await window.coach.saveNudgeSettings(readNudgeSettings());
    if (!result.ok) showNotice(result.error || 'Could not save reminder settings.', true);
    else showNudgeSettings(result.settings);
  });
}

$('auto-review').addEventListener('change', async () => {
  const result = await window.coach.saveAutoReview($('auto-review').checked);
  if (!result.ok) showNotice(result.error || 'Could not save the auto-review setting.', true);
  $('auto-review').checked = Boolean(result.ok && result.autoReview);
});

$('trend-button').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  $('trend-button').textContent = 'REVIEWING…';
  updateControls();
  try {
    const result = await window.coach.reviewRecentMatches();
    if (!result.ok) throw new Error(result.error || 'Could not review your recent matches.');
    $('trend-output').textContent = result.review;
    $('trend-output').hidden = false;
    $('trend-status').textContent = `Based on your last ${result.matchCount} complete matches. Not saved.`;
  } catch (error) {
    showNotice(error.message || 'Could not review your recent matches.', true);
  } finally {
    busy = false;
    $('trend-button').textContent = 'REVIEW MY LAST MATCHES';
    updateControls();
  }
});

$('focus-rating').addEventListener('change', async () => {
  if (!selectedMatchId) return;
  const matchId = selectedMatchId;
  const result = await window.coach.saveFocusRating({ matchId, rating: $('focus-rating').value });
  if (!result.ok) {
    showNotice(result.error || 'Could not save your rating.', true);
    return;
  }
  const index = matchHistory.findIndex((match) => match.id === matchId);
  if (index >= 0) matchHistory[index] = result.match;
  if (selectedMatch?.id === matchId) selectedMatch = result.match;
  renderProgress(matchHistory);
});

$('review-language').addEventListener('change', async () => {
  const result = await window.coach.saveReviewLanguage($('review-language').value);
  if (!result.ok) showNotice(result.error || 'Could not save the review language.', true);
  else $('review-language').value = result.language;
});

$('review-model').addEventListener('change', async () => {
  const result = await window.coach.saveReviewModel($('review-model').value);
  if (!result.ok) showNotice(result.error || 'Could not save the review model.', true);
  else $('review-model').value = result.model;
});

$('review-style').addEventListener('change', async () => {
  const result = await window.coach.saveReviewStyle($('review-style').value);
  if (!result.ok) showNotice(result.error || 'Could not save the review style.', true);
  else $('review-style').value = result.style;
});

$('progress-champion').addEventListener('change', () => renderProgress(matchHistory));

$('analyze-button').addEventListener('click', analyzeMatch);

$('use-focus').addEventListener('click', async () => {
  const focus = extractFocus($('review-output').textContent);
  if (!focus) return;
  const result = await window.coach.saveFocus(focus);
  if (!result.ok) {
    showNotice(result.error || 'Could not save your focus.', true);
    return;
  }
  $('focus-input').value = result.focus;
  showNotice('Next-game focus set. You can edit it above.');
});

$('copy-review').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('review-output').textContent);
    showNotice('Review copied.');
  } catch {
    showNotice('Could not copy. Select the review text and copy it manually.', true);
  }
});

$('delete-match').addEventListener('click', async () => {
  if (busy || !selectedMatch) return;
  await notesSavePromise;
  const result = await window.coach.deleteMatch(selectedMatch.id);
  if (!result.ok) {
    showNotice(result.error || 'Could not delete that match.', true);
    return;
  }
  await refreshMatchHistory(null);
  showNotice('Match deleted.');
});

$('export-matches').addEventListener('click', async () => {
  if (busy || matchHistory.length === 0) return;
  const result = await window.coach.exportMatches();
  if (!result.ok) showNotice(result.error || 'Could not export matches.', true);
  else if (result.exported) showNotice(`Exported ${result.count} matches.`);
});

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
    const focusResult = await window.coach.getFocus();
    if (focusResult.ok) $('focus-input').value = focusResult.focus;
    const styleResult = await window.coach.getReviewStyle();
    if (styleResult.ok) $('review-style').value = styleResult.style;
    await refreshSyncSettings();
    const pinResult = await window.coach.getAlwaysOnTop();
    if (pinResult.ok) $('always-on-top').checked = pinResult.alwaysOnTop;
    const limitResult = await window.coach.getHistoryLimit();
    if (limitResult.ok) $('history-limit').value = String(limitResult.limit);
    const nudgeResult = await window.coach.getNudgeSettings();
    if (nudgeResult.ok) showNudgeSettings(nudgeResult.settings);
    const autoResult = await window.coach.getAutoReview();
    if (autoResult.ok) $('auto-review').checked = autoResult.autoReview;
    const languageResult = await window.coach.getReviewLanguage();
    if (languageResult.ok) $('review-language').value = languageResult.language;
    const modelResult = await window.coach.getReviewModel();
    if (modelResult.ok) $('review-model').value = modelResult.model;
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
  window.setInterval(renderDiagnostics, 1000);
  renderDiagnostics();
})();
