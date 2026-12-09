import React, { useCallback, useEffect, useRef, useState } from 'react';
import { readStoredToken, request, storeToken, UnauthorizedError } from './api.js';

const ROWS_SHOWN = 15;
const LANGUAGES = [['en', 'English'], ['zh', '简体中文'], ['es', 'Español'], ['pt', 'Português (Brasil)'], ['vi', 'Tiếng Việt'], ['id', 'Bahasa Indonesia'], ['fil', 'Filipino'], ['ko', '한국어']];
const MODELS = [['openai/gpt-oss-20b', 'gpt-oss-20b (faster)'], ['openai/gpt-oss-120b', 'gpt-oss-120b (stronger)']];
const STYLES = [['balanced', 'Balanced'], ['blunt', 'Blunt'], ['supportive', 'Supportive']];
const dash = (value) => (value === null || value === undefined ? '–' : String(value));

function matchLabel(match) {
  const date = new Date(match.endedAt || match.startedAt || Date.now());
  const dateText = Number.isNaN(date.getTime()) ? 'Saved match' : date.toLocaleString();
  return `${dateText} · ${match.champion}${match.result ? ` · ${match.result}` : ''} · ${match.duration}${match.endReason === 'connection_lost_unconfirmed' ? ' · partial' : ''}${match.review ? ' · reviewed' : ''}`;
}

function Login({ onSignIn }) {
  const [value, setValue] = useState('');
  return (
    <section className="review-section">
      <div className="eyebrow">SIGN IN</div>
      <label className="field-label" htmlFor="token">Access token (COACH_TOKEN)</label>
      <input id="token" type="password" autoComplete="off" spellCheck="false" placeholder="Paste your access token"
        value={value} onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') onSignIn(value); }} />
      <button type="button" className="primary-button" onClick={() => onSignIn(value)}>SIGN IN</button>
    </section>
  );
}

function Progress({ lastSyncAt, progress, champion, onChampion, canTrend, busy, onTrend, trend, onExport, onBackup }) {
  const [showAll, setShowAll] = useState(false);
  const { champions = [], rows = [], averages = {}, trend: compare = '', form = '', latestFocus = '' } = progress || {};
  return (
    <section className="review-section">
      <div className="eyebrow">PROGRESS</div>
      <label className="field-label" htmlFor="progress-champion">Champion</label>
      <select id="progress-champion" value={champion} onChange={(e) => onChampion(e.target.value)}>
        <option value="">All champions</option>
        {champions.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
      {lastSyncAt && <div className="hint">{`Last upload from the desktop app: ${new Date(lastSyncAt).toLocaleString()}`}</div>}
      {latestFocus && <div className="hint">{`Latest practice focus from your reviews: ${latestFocus}`}</div>}
      {rows.length === 0 && <div className="hint">No matches yet. Sync them from the desktop app.</div>}
      {rows.length > 0 && (
        <>
          <table className="progress-table">
            <thead><tr><th>Match</th><th>CS@10</th><th>CS@15</th><th>Deaths</th><th>Vis/min</th></tr></thead>
            <tbody>
              {(showAll ? rows : rows.slice(0, ROWS_SHOWN)).map((row, index) => (
                <tr key={index}>
                  <td>{`${row.champion}${row.result ? ` ${row.result[0]}` : ''}${row.partial ? ' (partial)' : ''}`}</td>
                  <td>{dash(row.cs10)}</td><td>{dash(row.cs15)}</td><td>{dash(row.deaths)}</td><td>{dash(row.vision)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="hint">
            {`Average (complete matches): CS@10 ${dash(averages.cs10)} · CS@15 ${dash(averages.cs15)} · deaths ${dash(averages.deaths)} · vision/min ${dash(averages.vision)}${averages.record ? ` · ${averages.record}` : ''}${averages.focus ? ` · focus followed: ${averages.focus}` : ''}.${rows.length > ROWS_SHOWN ? ` Averages use all ${rows.length}.` : ''}${compare ? ` ${compare}` : ''}${form ? ` ${form}` : ''}`}
          </div>
          {rows.length > ROWS_SHOWN && (
            <button type="button" className="text-button" onClick={() => setShowAll(!showAll)}>
              {showAll ? `SHOW LATEST ${ROWS_SHOWN} ONLY` : `SHOW ALL ${rows.length} MATCHES`}
            </button>
          )}
        </>
      )}
      <button type="button" className="secondary trend-button" disabled={!canTrend || busy} onClick={onTrend}>REVIEW MY LAST MATCHES</button>
      {rows.length > 0 && <button type="button" className="text-button" onClick={onExport}>DOWNLOAD ALL MATCHES (CSV)</button>}
      {rows.length > 0 && <button type="button" className="text-button" onClick={onBackup}>DOWNLOAD BACKUP (JSON)</button>}
      {trend && <pre className="review-output">{trend}</pre>}
    </section>
  );
}

function CopyButton({ text }) {
  const [label, setLabel] = useState('COPY REVIEW');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setLabel('COPIED');
    } catch {
      setLabel('COPY FAILED');
    }
    setTimeout(() => setLabel('COPY REVIEW'), 2000);
  };
  return <button type="button" className="text-button" onClick={copy}>{label}</button>;
}

function MatchSection({ matches, selectedId, onSelect, hasGroqKey, busy, onNotes, onRating, onAnalyze, onDelete }) {
  const match = matches.find((entry) => entry.id === selectedId);
  const [notes, setNotes] = useState('');
  useEffect(() => { setNotes(match?.notes || ''); }, [match?.id]);

  const stats = match ? [
    match.csAt10 != null ? `CS@10 ${match.csAt10}` : null,
    match.csAt15 != null ? `CS@15 ${match.csAt15}` : null,
    match.visionScore != null ? `Vision ${match.visionScore}` : null,
    match.deathTimes?.length ? `Deaths seen at ${match.deathTimes.join(', ')}` : null
  ].filter(Boolean) : [];

  return (
    <section className="review-section">
      <div className="eyebrow">MATCHES</div>
      <label className="field-label" htmlFor="match-history">Saved matches</label>
      <select id="match-history" value={selectedId || ''} disabled={matches.length === 0} onChange={(e) => onSelect(e.target.value)}>
        {matches.length === 0 && <option value="">No saved matches</option>}
        {matches.map((entry) => <option key={entry.id} value={entry.id}>{matchLabel(entry)}</option>)}
      </select>
      {match && (
        <div className="match-card">
          <div className="review-champion">{`${match.champion} · ${match.position}`}</div>
          <div className="review-meta">{`${match.result ? `${match.result} · ` : ''}${match.duration} · ${match.sampleCount} snapshots · ${match.gameMode}`}</div>
          <div className="review-stats">
            <div><span className="stat-label">FINAL K / D / A</span><strong>{match.last.kda}</strong></div>
            <div><span className="stat-label">FINAL CS</span><strong>{`${match.last.cs} (${match.last.csPerMinute}/min)`}</strong></div>
            <div><span className="stat-label">FINAL GOLD</span><strong>{Number(match.last.gold).toLocaleString()}</strong></div>
          </div>
          <div className="review-stat-note">{stats.join(' · ') || `${match.csGained} CS gained · ${match.deathsAdded} deaths recorded`}</div>
          {match.focus && (
            <div>
              <label className="field-label" htmlFor="focus-rating">{`You set: “${match.focus}” — did you follow it?`}</label>
              <select id="focus-rating" value={match.focusFollowed || ''} disabled={busy} onChange={(e) => onRating(match.id, e.target.value)}>
                <option value="">Not rated</option><option value="yes">Yes</option><option value="partly">Partly</option><option value="no">No</option>
              </select>
            </div>
          )}
        </div>
      )}
      <label className="field-label" htmlFor="review-notes">Your notes (optional)</label>
      <textarea id="review-notes" rows="3" maxLength={900} placeholder="What felt difficult? What do you want to improve?"
        value={notes} disabled={!match || busy}
        onChange={(e) => setNotes(e.target.value)}
        onBlur={() => { if (match && notes !== (match.notes || '')) onNotes(match.id, notes); }} />
      <button type="button" disabled={!match || busy || !hasGroqKey} onClick={() => {
        if (match.review && !window.confirm('This match already has a saved review. Replace it with a new one?')) return;
        onAnalyze(match.id, notes);
      }}>{match?.review ? 'ANALYZE AGAIN' : 'ANALYZE SELECTED MATCH'}</button>
      {match?.review && <pre className="review-output">{match.review}</pre>}
      {match?.review && <CopyButton text={match.review} />}
      <button type="button" className="text-button" disabled={!match || busy} onClick={() => onDelete(match.id)}>DELETE THIS MATCH</button>
    </section>
  );
}

function SettingsSection({ settings, hasGroqKey, onChange }) {
  const field = (id, label, key, options) => (
    <>
      <label className="field-label" htmlFor={id}>{label}</label>
      <select id={id} value={settings[key]} onChange={(e) => onChange({ ...settings, [key]: e.target.value })}>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </>
  );
  return (
    <details className="settings">
      <summary>Review settings</summary>
      <div className="settings-content">
        {field('review-language', 'Review language', 'language', LANGUAGES)}
        {field('review-model', 'Review model', 'model', MODELS)}
        {field('review-style', 'Review style', 'style', STYLES)}
        <div className="hint">{hasGroqKey ? 'AI reviews use the GROQ_API_KEY set on the web service.' : 'No GROQ_API_KEY is set on the web service, so AI reviews are off.'}</div>
      </div>
    </details>
  );
}

export function App() {
  const [token, setToken] = useState('');
  const [signedIn, setSignedIn] = useState(false);
  const [notice, setNotice] = useState({ text: '', error: false });
  const [matches, setMatches] = useState([]);
  const [settings, setSettings] = useState({ style: 'balanced', model: 'openai/gpt-oss-20b', language: 'en' });
  const [hasGroqKey, setHasGroqKey] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [progress, setProgress] = useState(null);
  const [champion, setChampion] = useState('');
  const [trend, setTrend] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const say = (text, error = false) => setNotice({ text, error });

  const signOut = useCallback((message) => {
    storeToken('');
    setToken('');
    setSignedIn(false);
    setMatches([]);
    setProgress(null);
    setTrend('');
    say(message || '', Boolean(message));
  }, []);

  // Every call goes through here so a rejected token always signs the user out.
  const call = useCallback(async (method, path, body, withToken = token) => {
    try {
      return await request(withToken, method, path, body);
    } catch (error) {
      if (error instanceof UnauthorizedError) signOut('That token was not accepted. Sign in again.');
      throw error;
    }
  }, [token, signOut]);

  const loadProgress = useCallback(async (name, withToken = token) => {
    const data = await call('GET', `/api/progress?champion=${encodeURIComponent(name)}`, undefined, withToken);
    setProgress(data);
    if (name && !data.champions.includes(name)) setChampion('');
  }, [call, token]);

  const signIn = useCallback(async (value) => {
    const given = String(value || '').trim();
    if (!given) { say('Paste your access token first.', true); return; }
    // A free Render service sleeps when idle; tell the user why the first load is slow.
    const slowTimer = setTimeout(() => say('Waking up the web service… this can take up to a minute.'), 4000);
    try {
      const state = await call('GET', '/api/state', undefined, given);
      setToken(given);
      storeToken(given);
      setMatches(state.matches);
      setSettings(state.settings);
      setHasGroqKey(state.hasGroqKey);
      setLastSyncAt(state.lastSyncAt);
      setSelectedId(state.matches[0]?.id || null);
      clearTimeout(slowTimer);
      setSignedIn(true);
      say('');
      const data = await request(given, 'GET', '/api/progress?champion=');
      setProgress(data);
    } catch (error) {
      if (!(error instanceof UnauthorizedError)) say(error.message, true);
      else say('That token was not accepted.', true);
    } finally {
      clearTimeout(slowTimer);
    }
  }, [call]);

  useEffect(() => {
    const stored = readStoredToken();
    if (stored) signIn(stored);
  }, []);

  const run = async (task, successMessage) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await task();
      if (successMessage) say(successMessage);
    } catch (error) {
      if (!(error instanceof UnauthorizedError)) say(error.message, true);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const replaceMatch = (updated) => setMatches((list) => list.map((entry) => (entry.id === updated.id ? updated : entry)));

  const saveNotes = (id, notes) => call('PUT', `/api/matches/${encodeURIComponent(id)}/notes`, { notes })
    .then((data) => replaceMatch(data.match)).catch((error) => { if (!(error instanceof UnauthorizedError)) say(error.message, true); });

  const rate = (id, rating) => call('PUT', `/api/matches/${encodeURIComponent(id)}/focus-rating`, { rating })
    .then((data) => { replaceMatch(data.match); return loadProgress(champion); })
    .catch((error) => { if (!(error instanceof UnauthorizedError)) say(error.message, true); });

  const analyze = (id, notes) => run(async () => {
    await call('PUT', `/api/matches/${encodeURIComponent(id)}/notes`, { notes });
    say('Generating a retrospective review…');
    const data = await call('POST', `/api/matches/${encodeURIComponent(id)}/review`);
    replaceMatch(data.match);
  }, 'Review saved.');

  const trendReview = () => run(async () => {
    say('Reviewing your recent matches…');
    setTrend((await call('POST', '/api/trend-review')).review);
  }, 'Done. This review is not saved.');

  const remove = (id) => {
    if (!window.confirm('Delete this saved match from the web service?')) return;
    run(async () => {
      await call('DELETE', `/api/matches/${encodeURIComponent(id)}`);
      const rest = matches.filter((entry) => entry.id !== id);
      setMatches(rest);
      setSelectedId(rest[0]?.id || null);
      await loadProgress(champion);
    }, 'Match deleted.');
  };

  const download = (content, type, filename) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const exportCsv = () => run(async () => {
    const data = await call('GET', '/api/export');
    download(data.csv, 'text/csv;charset=utf-8', 'league-coach-matches.csv');
  }, 'CSV downloaded.');

  const exportBackup = () => run(async () => {
    const data = await call('GET', '/api/backup');
    download(JSON.stringify(data), 'application/json', 'league-coach-backup.json');
  }, 'Backup downloaded. Restore it in the desktop app with the Restore button.');

  const changeSettings = (next) => {
    setSettings(next);
    call('PUT', '/api/settings', next).then((data) => setSettings(data.settings))
      .catch((error) => { if (!(error instanceof UnauthorizedError)) say(error.message, true); });
  };

  const changeChampion = (name) => {
    setChampion(name);
    loadProgress(name).catch((error) => { if (!(error instanceof UnauthorizedError)) say(error.message, true); });
  };

  const completeCount = matches.filter((match) => match.endReason !== 'connection_lost_unconfirmed').length;

  return (
    <>
      <header className="titlebar">
        <div className="brand"><span className="dot"></span> LEAGUE COACH <span className="muted">/ WEB</span></div>
        <div className="window-actions">
          {signedIn && <button type="button" className="window-button" title="Sign out" aria-label="Sign out" onClick={() => signOut('Signed out.')}>×</button>}
        </div>
      </header>
      <main>
        {!signedIn && <Login onSignIn={signIn} />}
        <div className={`notice${notice.error ? ' error' : ''}`} aria-live="polite" hidden={!notice.text}>{notice.text}</div>
        {signedIn && (
          <div className="stack">
            <Progress lastSyncAt={lastSyncAt} progress={progress} champion={champion} onChampion={changeChampion}
              canTrend={hasGroqKey && completeCount >= 3} busy={busy} onTrend={trendReview} trend={trend} onExport={exportCsv} onBackup={exportBackup} />
            <MatchSection matches={matches} selectedId={selectedId} onSelect={setSelectedId} hasGroqKey={hasGroqKey}
              busy={busy} onNotes={saveNotes} onRating={rate} onAnalyze={analyze} onDelete={remove} />
            <SettingsSection settings={settings} hasGroqKey={hasGroqKey} onChange={changeSettings} />
          </div>
        )}
      </main>
    </>
  );
}
