'use strict';

const { normalizeModel, normalizeReviewLanguage, normalizeReviewStyle } = require('../coach-mvp/src/groq-client');

function normalizeSettings(value) {
  const input = value && typeof value === 'object' ? value : {};
  return {
    style: normalizeReviewStyle(input.style),
    model: normalizeModel(input.model),
    language: normalizeReviewLanguage(input.language)
  };
}

module.exports = { normalizeSettings };
