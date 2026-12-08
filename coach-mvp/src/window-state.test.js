'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isVisibleOnAny, sanitizeBounds, sanitizeWindowState } = require('./window-state');

test('sanitizeBounds keeps good bounds and rejects bad ones', () => {
  assert.deepEqual(sanitizeBounds({ x: 10.4, y: -20, width: 420, height: 760 }), { x: 10, y: -20, width: 420, height: 760 });
  assert.equal(sanitizeBounds(null), null);
  assert.equal(sanitizeBounds({ x: 0, y: 0, width: 100, height: 760 }), null);
  assert.equal(sanitizeBounds({ x: 0, y: 0, width: 420, height: 100 }), null);
  assert.equal(sanitizeBounds({ x: 'a', y: 0, width: 420, height: 760 }), null);
  assert.equal(sanitizeBounds({ x: 0, y: 0, width: 9000, height: 760 }), null);
  assert.equal(sanitizeBounds({ x: 999999, y: 0, width: 420, height: 760 }), null);
});

test('sanitizeWindowState defaults to always on top with no saved bounds', () => {
  assert.deepEqual(sanitizeWindowState(), { bounds: null, alwaysOnTop: true });
  assert.equal(sanitizeWindowState({ alwaysOnTop: false }).alwaysOnTop, false);
  assert.equal(sanitizeWindowState({ alwaysOnTop: 0 }).alwaysOnTop, true);
});

test('isVisibleOnAny rejects windows that would open off-screen', () => {
  const screens = [{ x: 0, y: 0, width: 1920, height: 1040 }];
  assert.equal(isVisibleOnAny({ x: 100, y: 100, width: 420, height: 760 }, screens), true);
  assert.equal(isVisibleOnAny({ x: 2500, y: 100, width: 420, height: 760 }, screens), false);
  assert.equal(isVisibleOnAny({ x: 1850, y: 100, width: 420, height: 760 }, screens), false);
  assert.equal(isVisibleOnAny(null, screens), false);
  assert.equal(isVisibleOnAny({ x: 0, y: 0, width: 420, height: 760 }, []), false);
});
