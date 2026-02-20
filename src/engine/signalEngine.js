// src/engine/signalEngine.js
import { RollingWindow } from './rolling.js';
import { splitFlow } from './features.js';

export function makeSignalEngine(config) {
  const absWin = new RollingWindow(config.abs.windowSec * 1000);
  const imbWin = new RollingWindow(config.imb.windowSec * 1000);

  let lastLow = null;
  let lastHigh = null;
  let tickSize = 0.1; // можно улучшить через markets

  function onTrade(trade) {
    const ts = trade.timestamp ?? Date.now();
    absWin.push(trade, ts);
    imbWin.push(trade, ts);
  }

  function onPrice(price) {
    if (price == null) return;
    lastLow = lastLow == null ? price : Math.min(lastLow, price);
    lastHigh = lastHigh == null ? price : Math.max(lastHigh, price);
  }

  function resetSwing() {
    lastLow = null;
    lastHigh = null;
  }

  // === LONG Signals ===

  function checkAbsorptionLong(lastPrice) {
    const trades = absWin.values();
    if (!trades.length || lastPrice == null) return null;

    const { sell, delta } = splitFlow(trades);

    if (sell < config.abs.sellNotional) return null;
    if (delta > -0.5 * config.abs.sellNotional) return null;

    const low = lastLow ?? lastPrice;
    const allowed = config.abs.maxNewLowTicks * tickSize;
    const noNewLow = (lastPrice - low) >= -allowed;

    if (!noNewLow) return null;

    return {
      type: 'ABSORPTION',
      side: 'buy',
      meta: { sell, delta, windowSec: config.abs.windowSec, lastPrice, low },
    };
  }

  function checkImbalanceLong(lastPrice) {
    const trades = imbWin.values();
    if (!trades.length || lastPrice == null) return null;

    const { buy, sell } = splitFlow(trades);
    if (buy < config.imb.minBuyNotional) return null;
    if (sell <= 0) return null;
    const ratio = buy / sell;
    if (ratio < config.imb.ratio) return null;

    return {
      type: 'IMBALANCE',
      side: 'buy',
      meta: { buy, sell, ratio, windowSec: config.imb.windowSec, lastPrice },
    };
  }

  // === SHORT Signals ===

  function checkAbsorptionShort(lastPrice) {
    const trades = absWin.values();
    if (!trades.length || lastPrice == null) return null;

    const { buy, delta } = splitFlow(trades);

    if (buy < config.abs.sellNotional) return null;
    if (delta < 0.5 * config.abs.sellNotional) return null;

    const high = lastHigh ?? lastPrice;
    const allowed = config.abs.maxNewLowTicks * tickSize;
    const noNewHigh = (high - lastPrice) >= -allowed;

    if (!noNewHigh) return null;

    return {
      type: 'ABSORPTION',
      side: 'sell',
      meta: { buy, delta, windowSec: config.abs.windowSec, lastPrice, high },
    };
  }

  function checkImbalanceShort(lastPrice) {
    const trades = imbWin.values();
    if (!trades.length || lastPrice == null) return null;

    const { buy, sell } = splitFlow(trades);

    if (sell < config.imb.minBuyNotional) return null;
    if (buy <= 0) return null;

    const ratio = sell / buy;
    if (ratio < config.imb.ratio) return null;

    return {
      type: 'IMBALANCE',
      side: 'sell',
      meta: { buy, sell, ratio, windowSec: config.imb.windowSec, lastPrice },
    };
  }

  function evaluateAll(lastPrice) {
    return {
      absorptionLong: checkAbsorptionLong(lastPrice),
      absorptionShort: checkAbsorptionShort(lastPrice),
      imbalanceLong: checkImbalanceLong(lastPrice),
      imbalanceShort: checkImbalanceShort(lastPrice),
    };
  }

  function evaluate(lastPrice) {
    const all = evaluateAll(lastPrice);
    return all.absorptionLong ?? all.absorptionShort ?? 
           all.imbalanceLong ?? all.imbalanceShort;
  }

  return { onTrade, onPrice, evaluate, evaluateAll, resetSwing };
}
