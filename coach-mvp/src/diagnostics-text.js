'use strict';

// Builds the plain-text Diagnostics report. Counts and yes/no flags only:
// no names, notes, reviews or keys.
function formatDiagnostics({ version, connected, secondsAgo, fields, history }) {
  const yesNo = (value) => (value ? 'yes' : 'NO');
  const matches = Array.isArray(history) ? history : [];
  const lines = [`League Coach ${version || '?'}`];

  if (connected && fields) {
    lines.push(`League connection: connected (updated ${secondsAgo}s ago)`);
    lines.push(`Your player found in the player list: ${yesNo(fields.playerFound)}`);
    lines.push(`CS field (creepScore) present: ${yesNo(fields.hasCreepScore)}`);
    lines.push(`Vision field (wardScore) present: ${yesNo(fields.hasWardScore)}`);
    lines.push(`Events list present: ${yesNo(fields.hasEvents)} (${fields.eventCount} events so far)`);
  } else {
    lines.push('League connection: not connected (live field checks need a running match)');
  }

  const complete = matches.filter((match) => match.endReason !== 'connection_lost_unconfirmed');
  const withResult = complete.filter((match) => match.result).length;
  const withVision = complete.filter((match) => typeof match.visionScore === 'number' && match.visionScore > 0).length;
  lines.push(`Saved matches: ${matches.length} (${complete.length} complete)`);
  lines.push(`Win/Loss captured: ${withResult} of ${complete.length} complete matches`);
  lines.push(`Vision score above 0: ${withVision} of ${complete.length} complete matches`);
  return lines.join('\n');
}

if (typeof module !== 'undefined' && module.exports) module.exports = { formatDiagnostics };
