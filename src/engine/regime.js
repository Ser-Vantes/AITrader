// src/engine/regime.js
import { RollingWindow } from './rolling.js';

function mean(arr) {
  if (!arr.length) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function std(arr) {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  const v = mean(arr.map(x => (x - m) ** 2));
  return Math.sqrt(v);
}

/**
 * Regime detector на основе:
 * - returns volatility (std of returns)
 * - slope (линейный наклон цены)
 * - efficiency = |Δprice| / Σ|Δprice|
 */
export function makeRegimeDetector({
  windowSec = 120,
  minVol = 0.00025,      // минимум волатильности (returns std)
  minEffTrend = 0.35,    // эффективность для тренда
  maxEffChop = 0.18,     // эффективность для чопа
  minSlopeZ = 0.9,       // наклон в сигмах (z-score)
} = {}) {
  const win = new RollingWindow(windowSec * 1000);

  let last = null;

  function onPrice(price, ts = Date.now()) {
    if (price == null) return;
    win.push(price, ts);
    last = price;
  }

  function metrics() {
    const prices = win.values();
    if (prices.length < 30) return null;

    const rets = [];
    const dps = [];
    for (let i = 1; i < prices.length; i++) {
      const r = (prices[i] - prices[i - 1]) / prices[i - 1];
      rets.push(r);
      dps.push(prices[i] - prices[i - 1]);
    }

    const vol = std(rets); // returns volatility
    const absMove = Math.abs(prices[prices.length - 1] - prices[0]);
    const sumAbs = dps.reduce((a, b) => a + Math.abs(b), 0);
    const eff = sumAbs > 0 ? absMove / sumAbs : 0;

    // slope: простой линейный наклон (OLS) по индексам
    const n = prices.length;
    const xMean = (n - 1) / 2;
    const yMean = mean(prices);

    let num = 0, den = 0;
    for (let i = 0; i < n; i++) {
      const dx = i - xMean;
      num += dx * (prices[i] - yMean);
      den += dx * dx;
    }
    const slope = den > 0 ? num / den : 0; // $ per step
    const noise = std(dps) || 1e-9;
    const slopeZ = Math.abs(slope) / noise; // "наклон в шуме"

    return { vol, eff, slope, slopeZ, last: prices[prices.length - 1] };
  }

  function classify() {
    const m = metrics();
    if (!m) return { regime: 'WARMUP', metrics: null };

    // если волатильность слишком низкая — обычно распил/флэт без edge
    if (m.vol < minVol) return { regime: 'CHOP', metrics: m };

    // тренд: достаточно направленности + наклон
    if (m.eff >= minEffTrend && m.slopeZ >= minSlopeZ) {
      return { regime: 'TREND', metrics: m };
    }

    // чоп: мало направленности (даже если вола есть)
    if (m.eff <= maxEffChop) {
      return { regime: 'CHOP', metrics: m };
    }

    // иначе — range (реакции от уровней)
    return { regime: 'RANGE', metrics: m };
  }

  return { onPrice, classify, metrics, getLast: () => last };
}
