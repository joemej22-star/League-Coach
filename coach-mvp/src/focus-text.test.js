'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extractFocus } = require('./focus-text');

test('extracts the first sentence under the Next practice focus heading', () => {
  const review = 'Numbers\n- 6/4/8\n\nLimits\n- sparse\n\nNext practice focus\nSpend gold when you hold 1,500+. Then recheck CS.';
  assert.equal(extractFocus(review), 'Spend gold when you hold 1,500+.');
});

test('handles markdown headings, bullets and bold', () => {
  const review = '## Next practice focus:\n- **Ward** the river before 3:00 each game';
  assert.equal(extractFocus(review), 'Ward the river before 3:00 each game');
});

test('returns empty when there is no focus section or text', () => {
  assert.equal(extractFocus('Numbers only'), '');
  assert.equal(extractFocus('Next practice focus\n\n'), '');
  assert.equal(extractFocus(''), '');
});

test('caps the focus at 120 characters', () => {
  assert.ok(extractFocus(`Next practice focus\n${'word '.repeat(60)}`).length <= 120);
});

test('handles the focus on the same line as the heading', () => {
  assert.equal(extractFocus('**Next practice focus:** Track your gold before each back.'), 'Track your gold before each back.');
});
