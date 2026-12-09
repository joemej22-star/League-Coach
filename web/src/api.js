const TOKEN_KEY = 'league-coach-token';

export function readStoredToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

export function storeToken(value) {
  try {
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage can be blocked; the token then lasts for this tab only.
  }
}

export class UnauthorizedError extends Error {}

export async function request(token, method, path, body) {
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
  if (response.status === 401) throw new UnauthorizedError(data.error || 'That token was not accepted.');
  if (!response.ok) throw new Error(data.error || `Request failed (HTTP ${response.status}).`);
  return data;
}
