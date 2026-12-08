'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { bearerToken, createThrottle, tokensMatch } = require('./auth');

test('tokensMatch compares values of any length without throwing', () => {
  assert.equal(tokensMatch('secret-secret-secret', 'secret-secret-secret'), true);
  assert.equal(tokensMatch('wrong', 'secret-secret-secret'), false);
  assert.equal(tokensMatch('', 'secret-secret-secret'), false);
});

test('bearerToken reads only a proper Bearer header', () => {
  assert.equal(bearerToken({ headers: { authorization: 'Bearer abc' } }), 'abc');
  assert.equal(bearerToken({ headers: { authorization: 'Basic abc' } }), '');
  assert.equal(bearerToken({ headers: {} }), '');
});

test('throttle blocks after the limit and clears after the window', () => {
  let time = 1000;
  const throttle = createThrottle({ max: 3, windowMs: 100, now: () => time });
  for (let i = 0; i < 3; i += 1) {
    assert.equal(throttle.isBlocked('ip'), false);
    throttle.recordFailure('ip');
  }
  assert.equal(throttle.isBlocked('ip'), true);
  assert.equal(throttle.isBlocked('other'), false);
  time += 101;
  assert.equal(throttle.isBlocked('ip'), false);
  throttle.recordFailure('ip');
  throttle.reset('ip');
  assert.equal(throttle.isBlocked('ip'), false);
});
