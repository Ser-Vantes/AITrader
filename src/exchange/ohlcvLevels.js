// src/exchange/ohlcvLevels.js
// Helper functions to fetch Yesterday and Asia High/Low from REST OHLCV
// Timezone: Europe/Zaporozhye (Europe/Kyiv)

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

function parseHHMM(s) {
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
 * Fetch Yesterday's High/Low from 1-day OHLCV
 * Returns { yHigh, yLow } or null if unavailable
 */
export async function fetchYesterdayHL(client, symbol) {
  try {
    // Get yesterday's UTC timestamp
    const now = Date.now();
    const yesterdayStart = dayStartTs(now) - 86400000; // Subtract 1 day
    
    // Fetch last 2 days to ensure we get yesterday
    const ohlcv = await client.fetchOHLCV(symbol, '1d', yesterdayStart, 3);
    
    if (!ohlcv || ohlcv.length < 2) return null;
    
    // Yesterday is the second to last candle (today is last)
    const yesterday = ohlcv[ohlcv.length - 2];
    if (!yesterday) return null;
    
    // [timestamp, open, high, low, close, volume]
    return {
      yHigh: yesterday[2],
      yLow: yesterday[3],
    };
  } catch (err) {
    console.error('fetchYesterdayHL error:', err.message);
    return null;
  }
}

/**
 * Fetch Asia session High/Low from 1-hour OHLCV
 * @param {Object} client - CCXT exchange client
 * @param {string} symbol - Trading symbol
 * @param {string} asiaRange - Asia range in format "HH:MM-HH:MM" (e.g., "00:00-08:00")
 * @returns {Promise<{asiaHigh: number, asiaLow: number}|null>}
 */
export async function fetchAsiaHL(client, symbol, asiaRange = '00:00-08:00') {
  try {
    const [asiaA, asiaB] = asiaRange.split('-');
    const asiaStartMin = parseHHMM(asiaA);
    const asiaEndMin = parseHHMM(asiaB);
    
    // Get today's Asia start in UTC
    const now = Date.now();
    const todayStart = dayStartTs(now);
    const asiaStartUtc = todayStart + (asiaStartMin * 60000);
    
    // Fetch 1-hour candles covering the Asia session
    // Add some buffer (12 hours should cover it)
    const since = asiaStartUtc - (4 * 3600000);
    const ohlcv = await client.fetchOHLCV(symbol, '1h', since, 24);
    
    if (!ohlcv || ohlcv.length === 0) return null;
    
    let asiaHigh = -Infinity;
    let asiaLow = Infinity;
    let hasAsiaData = false;
    
    for (const candle of ohlcv) {
      const [ts, , high, low] = candle;
      const m = hhmmInTZ(ts);
      
      // Check if this candle is within Asia session
      if (m >= asiaStartMin && m <= asiaEndMin) {
        asiaHigh = Math.max(asiaHigh, high);
        asiaLow = Math.min(asiaLow, low);
        hasAsiaData = true;
      }
    }
    
    if (!hasAsiaData) {
      // If no candles in Asia session yet today, try previous day's Asia
      const prevDayStart = todayStart - 86400000;
      const prevAsiaStart = prevDayStart + (asiaStartMin * 60000);
      const prevSince = prevAsiaStart - (4 * 3600000);
      const prevOhlcv = await client.fetchOHLCV(symbol, '1h', prevSince, 24);
      
      if (!prevOhlcv || prevOhlcv.length === 0) return null;
      
      for (const candle of prevOhlcv) {
        const [ts, , high, low] = candle;
        const m = hhmmInTZ(ts);
        
        if (m >= asiaStartMin && m <= asiaEndMin) {
          asiaHigh = Math.max(asiaHigh, high);
          asiaLow = Math.min(asiaLow, low);
          hasAsiaData = true;
        }
      }
    }
    
    if (!hasAsiaData || asiaHigh === -Infinity || asiaLow === Infinity) {
      return null;
    }
    
    return {
      asiaHigh,
      asiaLow,
    };
  } catch (err) {
    console.error('fetchAsiaHL error:', err.message);
    return null;
  }
}
