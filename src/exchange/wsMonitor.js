// src/exchange/wsMonitor.js
import { log } from '../logger.js';
import { syncTime, syncWsTime } from './client.js';

/**
 * Realized PnL from fills (watchMyTrades).
 * Supports LONG and SHORT.
 *
 * LONG  gross = (exitAvg - entryAvg) * qtyClosed
 * SHORT gross = (entryAvg - exitAvg) * qtyClosed
 * net = gross - fees(USDT)
 */
export function makeWsMonitor({
  ws,
  rest,     // not used heavily; kept for future reconcile
  symbol,
  repo,
  risk,
  notify,
}) {
  const state = {
    open: null,
  };

  function setOpenTrade(payload) {
    state.open = {
      ...payload,
      entryFilledQty: 0,
      entryNotional: 0,
      exitFilledQty: 0,
      exitNotional: 0,
      fees: 0,
      entryAvg: null,
      exitAvg: null,
      status: 'OPEN',
      closedBy: null,
    };
  }

  function hasOpen() {
    return !!state.open && state.open.status === 'OPEN';
  }

  function addFee(trade) {
    const fee = trade.fee;
    if (!fee || fee.cost == null) return;

    // Most Binance futures fees come as USDT. If not, we log and ignore.
    if (fee.currency && fee.currency !== 'USDT') {
      log.warn({ fee }, 'non-USDT fee currency; not subtracting');
      return;
    }
    state.open.fees += Number(fee.cost);
  }

  function onFill(trade) {
    if (!hasOpen()) return;

    const o = state.open;

    const side = trade.side; // 'buy' or 'sell'
    const amt = Number(trade.amount ?? 0);
    const px = Number(trade.price ?? 0);
    if (!amt || !px) return;

    addFee(trade);

    // Determine which fills are entry vs exit based on position direction:
    // - LONG: entry=buy, exit=sell
    // - SHORT: entry=sell, exit=buy
    const entrySide = o.side === 'buy' ? 'buy' : 'sell';
    const exitSide = o.side === 'buy' ? 'sell' : 'buy';

    if (side === entrySide) {
      o.entryFilledQty += amt;
      o.entryNotional += amt * px;
      o.entryAvg = o.entryNotional / o.entryFilledQty;
    } else if (side === exitSide) {
      o.exitFilledQty += amt;
      o.exitNotional += amt * px;
      o.exitAvg = o.exitNotional / o.exitFilledQty;
    }
  }

  function computePnl() {
    const o = state.open;
    if (!o || o.entryAvg == null || o.exitAvg == null) return null;

    const qtyClosed = o.exitFilledQty;
    if (qtyClosed <= 0) return null;

    let gross;
    if (o.side === 'buy') {
      // LONG: profit when exit > entry
      gross = (o.exitAvg - o.entryAvg) * qtyClosed;
    } else {
      // SHORT: profit when exit < entry
      gross = (o.entryAvg - o.exitAvg) * qtyClosed;
    }

    const fees = o.fees ?? 0;
    const net = gross - fees;

    return {
      qtyClosed,
      entryAvg: o.entryAvg,
      exitAvg: o.exitAvg,
      gross,
      fees,
      net,
    };
  }

  async function closeTrade(reason) {
    const now = Date.now();
    const o = state.open;
    if (!o) return;

    const pnl = computePnl();
    const exitPx = pnl?.exitAvg ?? o.exitAvg ?? null;
    const netPnl = pnl?.net ?? 0;

    o.status = 'CLOSED';
    o.closedBy = reason;

    repo.finishTrade({
      id: o.tradeId,
      ts_close: now,
      exit: exitPx,
      pnl: netPnl,
      status: 'CLOSED',
      meta: {
        closedBy: reason,
        side: o.side,
        entryAvg: pnl?.entryAvg ?? o.entryAvg,
        exitAvg: pnl?.exitAvg ?? o.exitAvg,
        qtyClosed: pnl?.qtyClosed ?? o.exitFilledQty,
        gross: pnl?.gross,
        fees: pnl?.fees,
        net: pnl?.net,
        orderIds: { entry: o.entryOrderId, stop: o.stopId, tp: o.tpId },
      },
    });

    // Report to risk manager
    if (risk?.onTradeClose) {
      risk.onTradeClose(netPnl);
    }

    // Calculate additional stats
    const entryPrice = pnl?.entryAvg ?? o.entryAvg;
    const exitPrice = pnl?.exitAvg ?? o.exitAvg;
    const qtyClosed = pnl?.qtyClosed ?? o.exitFilledQty;
    const tradeDuration = Math.round((now - o.ts_open) / 60000); // minutes
    
    // Calculate ROI %
    let roiPct = 0;
    if (entryPrice && qtyClosed) {
      if (o.side === 'buy') {
        roiPct = ((exitPrice - entryPrice) / entryPrice) * 100;
      } else {
        roiPct = ((entryPrice - exitPrice) / entryPrice) * 100;
      }
    }
    
    await notify(
      `✅ CLOSED ${symbol} ${o.side.toUpperCase()} ` +
      `entry=${entryPrice?.toFixed(1)} exit=${exitPrice?.toFixed(1)} ` +
      `qty=${qtyClosed?.toFixed(4)} PnL=${netPnl.toFixed(2)} USDT ` +
      `ROI=${roiPct.toFixed(2)}% Duration=${tradeDuration}m (${reason})`
    );

    state.open = null;
  }

  async function runMyTradesLoop() {
    while (true) {
      try {
        const trades = await ws.watchMyTrades(symbol);
        if (!Array.isArray(trades)) continue;

        for (const tr of trades) {
          if (!hasOpen()) continue;

          const oid = tr.order ?? tr.orderId ?? null;
          const ours =
            oid &&
            (oid === state.open.entryOrderId || oid === state.open.stopId || oid === state.open.tpId);

          // If no order id, still count it (symbol filter already applied)
          if (oid == null || ours) onFill(tr);

          // Close when we have effectively closed planned qty
          const planned = Number(state.open.qty ?? 0);
          if (planned > 0 && state.open.exitFilledQty >= planned * 0.999) {
            let reason = 'MANUAL/OTHER';
            if (oid === state.open.tpId) reason = 'TP';
            if (oid === state.open.stopId) reason = 'STOP';
            await closeTrade(reason);
          }
        }
      } catch (e) {
        log.warn({ err: e }, 'watchMyTrades loop error');
        // Handle InvalidNonce by re-syncing time and waiting before retry
        if (e.name === 'InvalidNonce' || e.message?.includes('InvalidNonce')) {
          log.warn('Re-syncing time due to InvalidNonce error');
          try {
            await syncTime(rest);
            await syncWsTime(ws, rest);
          } catch (syncErr) {
            log.warn({ err: syncErr }, 'Failed to re-sync time');
          }
          // Wait before retry to avoid immediate failure
          await new Promise(r => setTimeout(r, 2000));
        }
      }
    }
  }

  async function runOrdersLoop() {
    while (true) {
      try {
        const orders = await ws.watchOrders(symbol);
        if (!hasOpen() || !Array.isArray(orders)) continue;

        for (const o of orders) {
          const id = o.id;
          if (!id) continue;

          if (id === state.open.tpId && o.status === 'closed') {
            if (state.open.exitFilledQty > 0) await closeTrade('TP');
          }
          if (id === state.open.stopId && o.status === 'closed') {
            if (state.open.exitFilledQty > 0) await closeTrade('STOP');
          }
        }
      } catch (e) {
        log.warn({ err: e }, 'watchOrders loop error');
        // Handle InvalidNonce by re-syncing time and waiting before retry
        if (e.name === 'InvalidNonce' || e.message?.includes('InvalidNonce')) {
          log.warn('Re-syncing time due to InvalidNonce error');
          try {
            await syncTime(rest);
            await syncWsTime(ws, rest);
          } catch (syncErr) {
            log.warn({ err: syncErr }, 'Failed to re-sync time');
          }
          // Wait before retry to avoid immediate failure
          await new Promise(r => setTimeout(r, 2000));
        }
      }
    }
  }

  return {
    state,
    setOpenTrade,
    run: async () => {
      await Promise.all([runMyTradesLoop(), runOrdersLoop()]);
    },
  };
}
