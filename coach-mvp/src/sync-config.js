'use strict';

// Accepts the address of the user's own web service. Only https is allowed,
// except plain http to this computer for testing. Returns the clean origin.
function normalizeServerUrl(value) {
  let url;
  try {
    url = new URL(String(value || '').trim());
  } catch {
    throw new Error('Enter the full web service address, for example https://league-coach.onrender.com');
  }
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
    throw new Error('The web service address must start with https://');
  }
  if (url.username || url.password) throw new Error('Do not put a username or password in the address.');
  return url.origin;
}

function describeSyncResult(result) {
  const added = Number(result?.added) || 0;
  const updated = Number(result?.updated) || 0;
  const total = Number(result?.total) || 0;
  return `Synced: ${added} new, ${updated} updated. ${total} matches on the web service.`;
}

function normalizeLastSync(value) {
  const at = Number(value?.at);
  if (!value || typeof value !== 'object' || !Number.isFinite(at) || at <= 0) return null;
  return { at, ok: value.ok === true, message: String(value.message || '').slice(0, 200) };
}

function describeLastSync(value, now = Date.now()) {
  const last = normalizeLastSync(value);
  if (!last) return '';
  const minutes = Math.max(0, Math.round((now - last.at) / 60000));
  const ago = minutes < 1 ? 'just now'
    : minutes < 60 ? `${minutes} min ago`
      : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h ago`
        : `${Math.round(minutes / 1440)} days ago`;
  return last.ok ? `Last sync: ${ago}, OK.` : `Last sync attempt failed (${ago}): ${last.message || 'unknown error'}`;
}

module.exports = { describeLastSync, describeSyncResult, normalizeLastSync, normalizeServerUrl };
