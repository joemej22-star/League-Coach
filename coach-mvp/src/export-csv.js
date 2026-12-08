'use strict';

const COLUMNS = [
  ['Date', (m) => (Number.isFinite(Number(m.endedAt || m.startedAt)) ? new Date(Number(m.endedAt || m.startedAt)).toISOString() : '')],
  ['Champion', (m) => m.champion],
  ['Position', (m) => m.position],
  ['Mode', (m) => m.gameMode],
  ['Result', (m) => m.result],
  ['Duration', (m) => m.duration],
  ['KDA', (m) => m.last?.kda],
  ['CS', (m) => m.last?.cs],
  ['CS@10', (m) => m.csAt10],
  ['CS@15', (m) => m.csAt15],
  ['Vision/min', (m) => m.visionPerMinute],
  ['Peak unspent gold', (m) => m.peakUnspentGold],
  ['Death times', (m) => (Array.isArray(m.deathTimes) ? m.deathTimes.join(' ') : '')],
  ['Focus', (m) => m.focus],
  ['Focus followed (self-rated)', (m) => m.focusFollowed],
  ['Complete capture', (m) => (m.endReason === 'connection_lost_unconfirmed' ? 'no' : 'yes')]
];

// Quotes a value for CSV and defuses spreadsheet formulas (=, +, -, @) in
// free text such as the focus line.
function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text) && Number.isNaN(Number(text))) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(history) {
  const matches = Array.isArray(history) ? history : [];
  const lines = [COLUMNS.map(([name]) => csvCell(name)).join(',')];
  for (const match of matches) {
    lines.push(COLUMNS.map(([, read]) => csvCell(read(match))).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

module.exports = { toCsv, csvCell };
