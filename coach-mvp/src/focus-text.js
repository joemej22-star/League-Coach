'use strict';

// Pulls a short focus line out of a saved review's "Next practice focus"
// section. Returns '' when it cannot find one, so the button simply does nothing.
function extractFocus(review) {
  const text = String(review || '');
  const match = text.match(/next practice focus[:\s*#-]*([\s\S]*)$/i);
  if (!match) return '';
  const firstLine = match[1]
    .split('\n')
    .map((line) => line.replace(/^[\s>*#\-–•\d.)]+/, '').replace(/\*\*|__|`/g, '').trim())
    .find((line) => line.length > 0);
  if (!firstLine) return '';
  const sentence = firstLine.match(/^.*?[.!?](?=\s|$)/);
  return (sentence ? sentence[0] : firstLine).slice(0, 120).trim();
}

if (typeof module !== 'undefined' && module.exports) module.exports = { extractFocus };
