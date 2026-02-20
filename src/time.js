// src/time.js
// Time and session utilities
// Timezone: Europe/Zaporozhye

const TZ = 'Europe/Zaporozhye';

function parseHHMM(s) {
  if (!s) return null;
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
}

function hhmmInTZ(ts = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ts));

  const hh = Number(parts.find(p => p.type === 'hour').value);
  const mm = Number(parts.find(p => p.type === 'minute').value);
  return hh * 60 + mm;
}

/**
 * Check if current time is within any of the specified sessions
 * @param {string|string[]|null} session1 - Session string "HH:MM-HH:MM" or null
 * @param {string|string[]|null} session2 - Session string "HH:MM-HH:MM" or null
 * @returns {boolean} True if in any session, or if no sessions specified
 */
export function inSessions(session1, session2) {
  // If no sessions specified, always allow
  if (!session1 && !session2) return true;

  const sessions = [];
  if (session1) {
    if (Array.isArray(session1)) sessions.push(...session1);
    else sessions.push(session1);
  }
  if (session2) {
    if (Array.isArray(session2)) sessions.push(...session2);
    else sessions.push(session2);
  }

  if (sessions.length === 0) return true;

  const nowMin = hhmmInTZ();

  for (const s of sessions) {
    if (!s || typeof s !== 'string') continue;
    const [startStr, endStr] = s.split('-');
    if (!startStr || !endStr) continue;

    const startMin = parseHHMM(startStr);
    const endMin = parseHHMM(endStr);

    if (startMin === null || endMin === null) continue;

    // Handle overnight sessions (e.g., 20:00-04:00)
    if (endMin < startMin) {
      // Session crosses midnight
      if (nowMin >= startMin || nowMin <= endMin) return true;
    } else {
      // Normal session within same day
      if (nowMin >= startMin && nowMin <= endMin) return true;
    }
  }

  return sessions.length === 0;
}

/**
 * Get current time in Europe/Zaporozhye
 */
export function nowTZ() {
  return hhmmInTZ();
}
