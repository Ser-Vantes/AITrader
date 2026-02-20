// src/engine/levels.js
// Enhanced Levels model:
// - ROUND levels (e.g. every $50)
// - DAY High/Low (built from incoming prices)
// - YESTERDAY High/Low (seeded from REST OHLCV, optional)
// - ASIA High/Low (seeded from REST OHLCV, optional) + live updates during Asia window
//
// Timezone for day boundaries and Asia session: Europe/Zaporozhye

const TZ = 'Europe/Zaporozhye';

function dayStartTs(ts = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ts));

  const y = Number(parts.find(p => p.type === 'year').value);
  const m = Number(parts.find(p => p.type === 'month').value);
  const d = Number(parts.find(p => p.type === 'day').value);

  // Use the TZ-date to create a stable day key (UTC midnight for that date).
  return Date.UTC(y, m - 1, d, 0, 0, 0, 0);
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

function parseHHMM(s) {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
}

function nearestRound(price, step) {
  return Math.round(price / step) * step;
}

function dist(a, b) {
  return Math.abs(a - b);
}

export function makeLevels({
  roundStep = 50,
  asiaRange = '00:00-08:00', // TZ-local
} = {}) {
  // Current day rolling stats
  let curDayKey = null;
  let dayHigh = null;
  let dayLow = null;

  // Seeded levels (from REST)
  let yHigh = null;
  let yLow = null;

  let asiaHigh = null;
  let asiaLow = null;

  // Track which day the seeded Asia levels correspond to (optional but useful)
  let seededAsiaDayKey = null;

  // Asia range parsing
  const [asiaA, asiaB] = asiaRange.split('-');
  const asiaStartMin = parseHHMM(asiaA);
  const asiaEndMin = parseHHMM(asiaB);

  function rolloverIfNeeded(ts) {
    const dk = dayStartTs(ts);
    if (curDayKey == null) {
      curDayKey = dk;
      dayHigh = null;
      dayLow = null;
      // asiaHigh/Low can remain seeded (if present) for this day
      return;
    }

    if (dk !== curDayKey) {
      // New day => reset day H/L
      curDayKey = dk;
      dayHigh = null;
      dayLow = null;

      // Asia levels should be re-seeded for the new day; clear them.
      // (They can be re-seeded via seed() soon after midnight.)
      asiaHigh = null;
      asiaLow = null;
      seededAsiaDayKey = null;
    }
  }

  function inAsia(ts) {
    const m = hhmmInTZ(ts);
    return m >= asiaStartMin && m <= asiaEndMin;
  }

  function onPrice(price, ts = Date.now()) {
    if (price == null) return;

    rolloverIfNeeded(ts);

    dayHigh = dayHigh == null ? price : Math.max(dayHigh, price);
    dayLow = dayLow == null ? price : Math.min(dayLow, price);

    // During Asia window, refine asiaHigh/asiaLow live (if bot is running)
    if (inAsia(ts)) {
      // If Asia levels were seeded for a different day key, ignore them and start fresh
      const dk = dayStartTs(ts);
      if (seededAsiaDayKey != null && seededAsiaDayKey !== dk) {
        asiaHigh = null;
        asiaLow = null;
        seededAsiaDayKey = dk;
      }
      asiaHigh = asiaHigh == null ? price : Math.max(asiaHigh, price);
      asiaLow = asiaLow == null ? price : Math.min(asiaLow, price);
    }
  }

  /**
   * Seed levels from REST (optional).
   * You can call this at startup and/or daily (00:01).
   *
   * Example:
   * levels.seed({ yHigh: 52010, yLow: 50320, asiaHigh: 51200, asiaLow: 50850 });
   */
  function seed({ yHigh: yh, yLow: yl, asiaHigh: ah, asiaLow: al, ts = Date.now() } = {}) {
    if (yh != null) yHigh = yh;
    if (yl != null) yLow = yl;

    // Asia seeds should apply to "today" in TZ
    const dk = dayStartTs(ts);
    if (ah != null) {
      asiaHigh = ah;
      seededAsiaDayKey = dk;
    }
    if (al != null) {
      asiaLow = al;
      seededAsiaDayKey = dk;
    }
  }

  function snapshot() {
    return {
      dayHigh,
      dayLow,
      yHigh,
      yLow,
      asiaHigh,
      asiaLow,
      curDayKey,
      seededAsiaDayKey,
      asiaRange,
      roundStep,
    };
  }

  /**
   * Returns nearest "key level" and whether it's within tolUsd.
   * Candidates:
   * - ROUND
   * - DAY H/L
   * - YESTERDAY H/L (if seeded)
   * - ASIA H/L (if seeded or learned live)
   */
  function nearAnyKeyLevel(price, tolUsd = 15) {
    if (price == null) return { ok: false, why: 'NO_PRICE' };

    const round = nearestRound(price, roundStep);

    const candidates = [
      { name: `ROUND(${round})`, level: round },
      dayHigh != null ? { name: `DAY_HIGH(${dayHigh.toFixed(1)})`, level: dayHigh } : null,
      dayLow != null ? { name: `DAY_LOW(${dayLow.toFixed(1)})`, level: dayLow } : null,
      yHigh != null ? { name: `Y_HIGH(${yHigh.toFixed(1)})`, level: yHigh } : null,
      yLow != null ? { name: `Y_LOW(${yLow.toFixed(1)})`, level: yLow } : null,
      asiaHigh != null ? { name: `ASIA_HIGH(${asiaHigh.toFixed(1)})`, level: asiaHigh } : null,
      asiaLow != null ? { name: `ASIA_LOW(${asiaLow.toFixed(1)})`, level: asiaLow } : null,
    ].filter(Boolean);

    let best = { d: Infinity, which: null, level: null };
    for (const c of candidates) {
      const d = dist(price, c.level);
      if (d < best.d) best = { d, which: c.name, level: c.level };
    }

    return {
      ok: best.d <= tolUsd,
      bestDist: best.d,
      which: best.which,
      level: best.level,
      round,
      ...snapshot(),
    };
  }

  return {
    onPrice,
    seed,
    snapshot,
    nearAnyKeyLevel,
  };
}
