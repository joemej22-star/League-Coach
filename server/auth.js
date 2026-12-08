'use strict';

const crypto = require('node:crypto');

function digest(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

// Constant-time comparison (hashing first makes the lengths equal).
function tokensMatch(given, expected) {
  return crypto.timingSafeEqual(digest(given), digest(expected));
}

function bearerToken(req) {
  const match = /^Bearer (.+)$/.exec(String(req.headers.authorization || ''));
  return match ? match[1].trim() : '';
}

// Blocks an address after too many wrong tokens in a window.
function createThrottle({ max = 20, windowMs = 10 * 60 * 1000, now = Date.now } = {}) {
  const failures = new Map();

  function prune() {
    if (failures.size < 1000) return;
    for (const [key, entry] of failures) {
      if (entry.resetAt <= now()) failures.delete(key);
    }
  }

  return {
    isBlocked(key) {
      const entry = failures.get(key);
      if (!entry) return false;
      if (entry.resetAt <= now()) {
        failures.delete(key);
        return false;
      }
      return entry.count >= max;
    },
    recordFailure(key) {
      prune();
      const entry = failures.get(key);
      if (!entry || entry.resetAt <= now()) failures.set(key, { count: 1, resetAt: now() + windowMs });
      else entry.count += 1;
    },
    reset(key) {
      failures.delete(key);
    }
  };
}

module.exports = { bearerToken, createThrottle, tokensMatch };
