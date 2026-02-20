// src/exchange/execution.js
// Binance USDT-M Futures execution (LONG+SHORT safe)

export async function ensureLeverageAndMargin(rest, symbol, leverage = 50, marginMode = 'cross') {
  try {
    try {
      await rest.setMarginMode(marginMode, symbol);
    } catch (_) {
      // ignore if not supported / already set
    }

    try {
      await rest.setLeverage(leverage, symbol);
    } catch (e) {
      console.warn('setLeverage failed:', e?.message ?? e);
    }
  } catch (e) {
    console.warn('ensureLeverageAndMargin error:', e?.message ?? e);
  }
}

/**
 * Market entry order
 * side: 'buy' (LONG) or 'sell' (SHORT)
 */
export async function marketEnter(rest, symbol, side, qty, paper = true) {
  const orderSide = String(side).toLowerCase() === 'buy' ? 'buy' : 'sell';

  if (paper) {
    return {
      id: `paper-entry-${Date.now()}`,
      status: 'closed',
      filled: qty,
      side: orderSide,
      average: null,
    };
  }

  return await rest.createOrder(symbol, 'market', orderSide, qty);
}

/**
 * Place reduce-only STOP and TP (market-triggered) for Binance Futures.
 * side: entry side ('buy' or 'sell')
 * stopPrice/tpPrice: absolute prices
 */
export async function placeReduceOnlyStops(rest, symbol, side, qty, stopPrice, tpPrice, paper = true) {
  const entrySide = String(side).toLowerCase() === 'buy' ? 'buy' : 'sell';
  const exitSide = entrySide === 'buy' ? 'sell' : 'buy';

  // Paper mode
  if (paper) {
    const ts = Date.now();
    return {
      stop: { id: `paper-stop-${ts}`, status: 'open', stopPrice },
      tp: { id: `paper-tp-${ts}`, status: 'open', stopPrice: tpPrice },
    };
  }

  // Binance params (optional)
  // workingType: 'MARK_PRICE' can reduce stop-hunting on last price spikes; choose what you want.
  const commonParams = {
    reduceOnly: true,
    // workingType: 'MARK_PRICE',
  };

  let stop = null;
  let tp = null;

  // STOP: triggered at stopPrice, executes market on exitSide
  try {
    stop = await rest.createOrder(
      symbol,
      'stop_market',
      exitSide,
      qty,
      undefined,
      { ...commonParams, stopPrice }
    );
  } catch (e) {
    console.error('stop_market order failed:', e?.message ?? e);
  }

  // TP: triggered at tpPrice, executes market on exitSide
  try {
    tp = await rest.createOrder(
      symbol,
      'take_profit_market',
      exitSide,
      qty,
      undefined,
      { ...commonParams, stopPrice: tpPrice }
    );
  } catch (e) {
    console.error('take_profit_market order failed:', e?.message ?? e);
  }

  return {
    stop: stop ? { id: stop.id, status: stop.status, stopPrice, order: stop } : { id: null, status: 'rejected', stopPrice },
    tp: tp ? { id: tp.id, status: tp.status, stopPrice: tpPrice, order: tp } : { id: null, status: 'rejected', stopPrice: tpPrice },
  };
}

/**
 * Cancel all open orders for a symbol
 */
export async function cancelAllOrders(rest, symbol) {
  try {
    const orders = await rest.fetchOpenOrders(symbol);
    for (const order of orders) {
      try {
        await rest.cancelOrder(order.id, symbol);
      } catch (e) {
        console.warn('cancelOrder failed:', order.id, e?.message ?? e);
      }
    }
  } catch (e) {
    console.warn('cancelAllOrders error:', e?.message ?? e);
  }
}

/**
 * Close position at market (reduce)
 * side: position side ('buy' = long position; 'sell' = short position)
 */
export async function marketClose(rest, symbol, side, qty, paper = true) {
  const posSide = String(side).toLowerCase() === 'buy' ? 'buy' : 'sell';
  const exitSide = posSide === 'buy' ? 'sell' : 'buy';

  if (paper) {
    return {
      id: `paper-close-${Date.now()}`,
      status: 'closed',
      filled: qty,
      side: exitSide,
    };
  }

  return await rest.createOrder(symbol, 'market', exitSide, qty, undefined, { reduceOnly: true });
}
