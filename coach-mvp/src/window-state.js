'use strict';

const MIN_WIDTH = 360;
const MIN_HEIGHT = 600;
const MAX_SIZE = 5000;

function wholeNumber(value) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? number : null;
}

// Returns clean bounds, or null if the saved value is unusable.
function sanitizeBounds(value) {
  if (!value || typeof value !== 'object') return null;
  const x = wholeNumber(value.x);
  const y = wholeNumber(value.y);
  const width = wholeNumber(value.width);
  const height = wholeNumber(value.height);
  if ([x, y, width, height].some((n) => n === null)) return null;
  if (width < MIN_WIDTH || height < MIN_HEIGHT || width > MAX_SIZE || height > MAX_SIZE) return null;
  if (Math.abs(x) > 20000 || Math.abs(y) > 20000) return null;
  return { x, y, width, height };
}

function sanitizeWindowState(value) {
  const input = value && typeof value === 'object' ? value : {};
  return {
    bounds: sanitizeBounds(input.bounds),
    alwaysOnTop: input.alwaysOnTop !== false
  };
}

// True when at least a 100x50 piece of the window is inside some display, so a
// saved position on an unplugged monitor does not open off-screen.
function isVisibleOnAny(bounds, workAreas) {
  if (!bounds || !Array.isArray(workAreas)) return false;
  return workAreas.some((area) => {
    const overlapWidth = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const overlapHeight = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    return overlapWidth >= 100 && overlapHeight >= 50;
  });
}

module.exports = { isVisibleOnAny, sanitizeBounds, sanitizeWindowState };
