// src/engine/vwapPoc.js
// Daily VWAP + Daily POC (Point of Control) computed from live trades.
// - VWAP = sum(price * volume) / sum(volume)  (volume in BASE, e.g. BTC)
// - POC  = price bucket with the highest accumulated volume (base volume)
//
// Day boundary resets by Europe/Zaporozhye date.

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

  return Date.UTC(y, m - 1, d, 0, 0, 0, 0);
}

function bucketPrice(price, stepUsd) {
  return Math.round(price / stepUsd) * stepUsd;
}

export function makeVwapPoc({ bucketUsd = 5 } = {}) {
  let curDayKey = null;

  // VWAP accumulators (base volume)
  let pv = 0; // sum(price * amount)
  let v = 0;  // sum(amount)

  // Histogram for POC: bucketed price -> base volume
  const hist = new Map();

  function rolloverIfNeeded(ts) {
    const dk = dayStartTs(ts);
    if (curDayKey == null) curDayKey = dk;

    if (dk !== curDayKey) {
      curDayKey = dk;
      pv = 0;
      v = 0;
      hist.clear();
    }
  }

  function onTrade(trade) {
    const ts = trade.timestamp ?? Date.now();
    rolloverIfNeeded(ts);

    const price = Number(trade.price ?? 0);
    const amount = Number(trade.amount ?? 0);
    if (!price || !amount) return;

    pv += price * amount;
    v += amount;

    const b = bucketPrice(price, bucketUsd);
    hist.set(b, (hist.get(b) ?? 0) + amount);
  }

  function getVWAP() {
    return v > 0 ? (pv / v) : null;
  }

  function getPOC() {
    if (hist.size === 0) return null;
    let bestPrice = null;
    let bestVol = -Infinity;
    for (const [p, vol] of hist.entries()) {
      if (vol > bestVol) {
        bestVol = vol;
        bestPrice = p;
      }
    }
    return bestPrice;
  }

  function snapshot() {
    return {
      dayKey: curDayKey,
      vwap: getVWAP(),
      poc: getPOC(),
      volumeBase: v,
      bucketUsd,
      histSize: hist.size,
    };
  }

  return {
    onTrade,
    getVWAP,
    getPOC,
    snapshot,
  };
}
