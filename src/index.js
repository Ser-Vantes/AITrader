import { config } from './config.js';
import { log } from './logger.js';
import { notify } from './discord.js';

import { makeRepo } from './db/repo.js';

import { makeClientREST, makeClientWS, syncTime, syncWsTime } from './exchange/client.js';
import { makeMarketStream } from './exchange/marketStream.js';
import { ensureLeverageAndMargin, marketEnter, placeReduceOnlyStops } from './exchange/execution.js';
import { makeWsMonitor } from './exchange/wsMonitor.js';
import { fetchYesterdayHL, fetchAsiaHL } from './exchange/ohlcvLevels.js';

import { inSessions } from './time.js';

import { makeSignalEngine } from './engine/signalEngine.js';
import { makeRiskManager } from './engine/riskManager.js';
import { makeRegimeDetector } from './engine/regime.js';
import { makeLevels } from './engine/levels.js';
import { makeVwapPoc } from './engine/vwapPoc.js';

function clamp(x, a, b) {
  return Math.max(a, Math.min(b, x));
}

async function main() {
  const repo = await makeRepo();

  const ws = makeClientWS();
  const rest = makeClientREST();

  // Sync time with Binance before any API calls
  await syncTime(rest);
  // Also sync WS client time to prevent InvalidNonce errors
  await syncWsTime(ws, rest);

  await rest.loadMarkets();
  await ensureLeverageAndMargin(rest, config.symbol);

  const stream = makeMarketStream(ws, config.symbol);

  const signalEngine = makeSignalEngine(config);
  const risk = makeRiskManager(config);

  const regime = makeRegimeDetector(config.regime ?? {});
  const levels = makeLevels({ roundStep: 50, asiaRange: config.asiaRange });
  const vwapPoc = makeVwapPoc({ bucketUsd: config.vwapPocBucketUsd });

  const monitor = makeWsMonitor({
    ws,
    rest,
    symbol: config.symbol,
    repo,
    risk,
    notify,
  });
  monitor.run().catch((e) => log.error({ err: e }, 'monitor crashed'));

  await notify(`✅ Bot started ${config.symbol} PAPER=${config.paper ? 1 : 0}`);

  // Balance (simple)
  let balanceUsd = 10000;
  try {
    if (!config.paper) {
      const b = await rest.fetchBalance();
      balanceUsd = b?.total?.USDT ?? b?.free?.USDT ?? balanceUsd;
    }
  } catch (e) {
    log.warn({ err: e }, 'fetchBalance failed; using fallback balanceUsd=10000');
  }

  async function refreshLevels() {
    try {
      const y = await fetchYesterdayHL(rest, config.symbol);
      const a = await fetchAsiaHL(rest, config.symbol, config.asiaRange);

      levels.seed({
        yHigh: y?.yHigh,
        yLow: y?.yLow,
        asiaHigh: a?.asiaHigh,
        asiaLow: a?.asiaLow,
      });

      const snap = levels.snapshot();
      await notify(
        `📌 LEVELS seeded: YH=${snap.yHigh?.toFixed?.(1)} YL=${snap.yLow?.toFixed?.(1)} ` +
        `ASIAH=${snap.asiaHigh?.toFixed?.(1)} ASIAL=${snap.asiaLow?.toFixed?.(1)} range=${config.asiaRange}`
      );
    } catch (e) {
      log.warn({ err: e }, 'refreshLevels failed');
      await notify(`⚠️ LEVELS seed failed: ${e?.message ?? e}`);
    }
  }

  await refreshLevels();

  // Warm price state
  setInterval(async () => {
    try {
      const tk = await stream.ticker();
      const p = tk?.last;
      if (p == null) return;
      signalEngine.onPrice(p);
      regime.onPrice(p);
      levels.onPrice(p);
    } catch {}
  }, 500);

  // Periodic time sync to prevent InvalidNonce errors (every 5 minutes)
  setInterval(async () => {
    try {
      await syncTime(rest);
      await syncWsTime(ws, rest);
      log.info('Periodic time sync completed');
    } catch (e) {
      log.warn({ err: e }, 'Periodic time sync failed');
    }
  }, 5 * 60 * 1000);

  // Debug throttle
  let lastDbg = 0;

  for await (const t of stream.trades()) {
    const now = Date.now();
    const lastPrice = Number(t.price);
    if (!lastPrice) continue;

    // Debug: log first few trades to confirm loop is working
    console.log(`[PRICE] ${lastPrice}`);

    // feed engines
    signalEngine.onTrade(t);
    vwapPoc.onTrade(t);

    signalEngine.onPrice(lastPrice);
    regime.onPrice(lastPrice);
    levels.onPrice(lastPrice);

    // one position at a time
    if (monitor.state.open) {
      // console.log('[trade] position already open, skipping');
      continue;
    }

    // risk/session gate
    const sessionOk = inSessions(config.session1, config.session2);
    const dailyPnl = repo.pnlToday(now);
    const gate = risk.canTrade(now, sessionOk, dailyPnl, balanceUsd);
    if (!gate.ok) {
      // console.log('[trade] risk gate blocked:', gate.reason);
      continue;
    }

    // regime
    const r = regime.classify();
    
    // debug snapshot - show every 5 seconds
    if (Date.now() - lastDbg > 5_000) {
      lastDbg = Date.now();
      const ls = levels.snapshot();
      const vps = vwapPoc.snapshot();
      const all = signalEngine.evaluateAll(lastPrice);
      console.log(
        `[DBG] px=${lastPrice.toFixed(1)} ` +
        `YH=${ls.yHigh?.toFixed?.(1) ?? 'N/A'} YL=${ls.yLow?.toFixed?.(1) ?? 'N/A'} ` +
        `VWAP=${vps.vwap?.toFixed?.(1) ?? 'N/A'} POC=${vps.poc?.toFixed?.(1) ?? 'N/A'} ` +
        `regime=${r.regime} ` +
        `absL=${!!all.absorptionLong} absS=${!!all.absorptionShort} ` +
        `imbL=${!!all.imbalanceLong} imbS=${!!all.imbalanceShort}`
      );
    }
    
    if (r.regime === 'WARMUP' || r.regime === 'CHOP') {
      // console.log('[trade] regime:', r.regime);
      continue;
    }

    // candidates
    const all = signalEngine.evaluateAll(lastPrice);
    const vp = vwapPoc.snapshot();
    const vwap = vp.vwap;
    const poc = vp.poc;
    const near = levels.nearAnyKeyLevel(lastPrice, config.levelTolUsd);

    let sig = null;

    // TREND: choose side by slope sign
    if (r.regime === 'TREND') {
      const slope = r.metrics?.slope ?? 0;

      if (slope > 0) {
        // LONG continuation; VWAP filter
        if (vwap != null && lastPrice < vwap) continue;
        sig = all.imbalanceLong;
      } else if (slope < 0) {
        // SHORT continuation; VWAP filter
        if (vwap != null && lastPrice > vwap) continue;
        sig = all.imbalanceShort;
      }
    }

    // RANGE: trade reversals from key levels/POC
    if (r.regime === 'RANGE') {
      const nearPoc = (poc != null) ? Math.abs(lastPrice - poc) <= config.levelTolUsd : false;
      if (!near.ok && !nearPoc) continue;

      // Pick absorption direction by where price is relative to POC (fallback to slope if no POC)
      if (poc != null) {
        sig = (lastPrice >= poc) ? all.absorptionShort : all.absorptionLong;
      } else {
        const slope = r.metrics?.slope ?? 0;
        sig = slope >= 0 ? all.absorptionLong : all.absorptionShort;
      }
    }

    if (!sig) continue;

    // choose stop distance
    const stopUsd = clamp(
      sig.type === 'ABSORPTION' ? config.stopUsdMin : (config.stopUsdMin + config.stopUsdMax) / 2,
      config.stopUsdMin,
      config.stopUsdMax
    );

    // sizing (same for both; qty in BTC)
    const { qtyBTC } = risk.calcQty(balanceUsd, stopUsd, lastPrice);
    const qty = Number(qtyBTC.toFixed(4));
    if (!qty || qty <= 0) continue;

    // entry/stop/tp symmetric
    const entry = lastPrice;
    let stop, tp;

    if (sig.side === 'buy') {
      stop = entry - stopUsd;
      tp = entry + stopUsd * config.tpR;
    } else {
      stop = entry + stopUsd;
      tp = entry - stopUsd * config.tpR;
    }

    const tradeId = Number(repo.openTrade({
      ts_open: now,
      symbol: config.symbol,
      side: sig.side,     // store true direction
      qty,
      entry,
      stop,
      tp,
      status: 'OPEN',
      meta: {
        sig,
        regime: r.regime,
        metrics: r.metrics,
        nearLevel: near.ok ? near.which : null,
        vwap,
        poc,
        stopUsd,
        paper: config.paper,
      },
    }));

    // Calculate stats for notification
    const rr = config.tpR; // Risk:Reward ratio
    const stopDist = Math.abs(entry - stop);
    const tpDist = Math.abs(tp - entry);
    const rrActual = (tpDist / stopDist).toFixed(2);
    
    await notify(
      `📌 OPEN ${config.symbol} ${sig.side.toUpperCase()} @${entry.toFixed(1)} ` +
      `stop=${stop.toFixed(1)} tp=${tp.toFixed(1)} qty=${qty} ` +
      `R:R=1:${rrActual} REGIME=${r.regime} VWAP=${vwap?.toFixed?.(1) ?? 'n/a'} ` +
      `LEVEL=${near.ok ? near.which : 'NONE'}`
    );

    try {
      // entry side is buy/sell
      const entryOrder = await marketEnter(rest, config.symbol, sig.side, qty, config.paper);
      const brackets = await placeReduceOnlyStops(rest, config.symbol, sig.side, qty, stop, tp, config.paper);

      monitor.setOpenTrade({
        tradeId,
        side: sig.side, // monitor knows if LONG or SHORT
        qty,
        entryPlanned: entry,
        entryOrderId: entryOrder?.id ?? null,
        stopId: brackets?.stop?.id ?? null,
        tpId: brackets?.tp?.id ?? null,
        ts_open: now, // track when trade was opened
      });

      await notify(
        `🟢 ENTERED ${config.symbol} ${sig.side.toUpperCase()} qty=${qty} ` +
        `entry=${entry.toFixed(1)} stop=${stop.toFixed(1)} tp=${tp.toFixed(1)} ` +
        `R:R=1:${rrActual} SL=${stopId ?? 'n/a'} TP=${tpId ?? 'n/a'}`
      );

      signalEngine.resetSwing();
    } catch (e) {
      await notify(`❌ ENTER FAILED: ${e?.message ?? e}`);
      repo.finishTrade({
        id: tradeId,
        ts_close: Date.now(),
        exit: null,
        pnl: 0,
        status: 'FAILED',
        meta: { err: String(e) },
      });
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
