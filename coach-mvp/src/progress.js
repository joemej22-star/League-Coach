'use strict';

// Builds the Progress table from saved match summaries. Pure and display-only.
function deathsFromKda(kda) {
  const parts = String(kda || '').split('/');
  const deaths = Number(parts[1]);
  return Number.isFinite(deaths) ? deaths : null;
}

function average(values, digits = 1) {
  const numbers = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (numbers.length === 0) return null;
  return Number((numbers.reduce((sum, value) => sum + value, 0) / numbers.length).toFixed(digits));
}

function summarizeProgress(history) {
  const matches = Array.isArray(history) ? history : [];
  const rows = matches.map((match) => ({
    champion: String(match.champion || '?'),
    result: match.result || null,
    cs10: match.csAt10 ?? null,
    cs15: match.csAt15 ?? null,
    deaths: deathsFromKda(match.last?.kda),
    vision: match.visionPerMinute ?? null,
    focusFollowed: match.focusFollowed || '',
    partial: match.endReason === 'connection_lost_unconfirmed'
  }));

  // Partial captures are shown but left out of the averages.
  const complete = rows.filter((row) => !row.partial);
  const wins = complete.filter((row) => row.result === 'Win').length;
  const known = complete.filter((row) => row.result).length;

  const rated = complete.filter((row) => ['yes', 'partly', 'no'].includes(row.focusFollowed));
  const count = (value) => rated.filter((row) => row.focusFollowed === value).length;
  const focus = rated.length
    ? `${count('yes')} yes, ${count('partly')} partly, ${count('no')} no`
    : null;

  return {
    rows,
    averages: {
      cs10: average(complete.map((row) => row.cs10)),
      cs15: average(complete.map((row) => row.cs15)),
      deaths: average(complete.map((row) => row.deaths)),
      vision: average(complete.map((row) => row.vision), 2),
      record: known ? `${wins}W ${known - wins}L` : null,
      focus
    }
  };
}

// Distinct champion names in the history, sorted, for the filter dropdown.
function championOptions(history) {
  const names = (Array.isArray(history) ? history : [])
    .map((match) => String(match?.champion || '').trim())
    .filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}

function filterByChampion(history, champion) {
  const list = Array.isArray(history) ? history : [];
  const name = String(champion || '');
  return name ? list.filter((match) => match?.champion === name) : list;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { championOptions, filterByChampion, summarizeProgress };
