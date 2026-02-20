// src/engine/riskManager.js
// Risk management engine

export function makeRiskManager(config) {
  const riskPerTrade = config.riskPerTrade ?? 0.005; // 0.5% of balance
  const dailyDrawdownLimit = config.dailyDrawdownLimit ?? 0.01; // 1%
  const maxLossesInRow = config.maxLossesInRow ?? 3;
  const pauseMinutesAfterStreak = config.pauseMinutesAfterStreak ?? 60;

  let dailyStartBalance = null;
  let streakCount = 0;
  let pauseUntil = 0;

  /**
   * Calculate position size based on risk parameters
   */
  function calcQty(balanceUsd, stopUsd, price) {
    if (!balanceUsd || !stopUsd || !price || price <= 0) {
      return { qtyBTC: 0, riskUsd: 0 };
    }

    const riskUsd = balanceUsd * riskPerTrade;
    const qtyBTC = riskUsd / stopUsd;
    
    return {
      qtyBTC,
      riskUsd,
    };
  }

  /**
   * Check if we can trade based on risk rules
   */
  function canTrade(now, sessionOk, dailyPnl, balanceUsd) {
    // Initialize daily start balance if not set
    if (dailyStartBalance === null) {
      dailyStartBalance = balanceUsd;
    }

    // Check if we're in a pause after streak
    if (now < pauseUntil) {
      return {
        ok: false,
        reason: 'PAUSE_AFTER_STREAK',
        remainingMs: pauseUntil - now,
      };
    }

    // Check session
    if (!sessionOk) {
      return {
        ok: false,
        reason: 'OUTSIDE_SESSION',
      };
    }

    // Check daily drawdown
    const dailyReturn = dailyPnl / dailyStartBalance;
    if (dailyReturn <= -dailyDrawdownLimit) {
      return {
        ok: false,
        reason: 'DAILY_DRAWDOWN_HIT',
      };
    }

    // Check consecutive losses
    if (streakCount >= maxLossesInRow) {
      return {
        ok: false,
        reason: 'LOSS_STREAK_LIMIT',
      };
    }

    return {
      ok: true,
      reason: null,
    };
  }

  /**
   * Report a completed trade result (for tracking loss streaks)
   */
  function onTradeClose(pnl) {
    if (pnl < 0) {
      streakCount++;
      if (streakCount >= maxLossesInRow) {
        pauseUntil = Date.now() + (pauseMinutesAfterStreak * 60 * 1000);
      }
    } else {
      streakCount = 0;
    }
  }

  // Alias for compatibility
  onTradeClose = onTradeClose;

  /**
   * Reset daily tracking (call at start of new day)
   */
  function resetDaily(newBalance) {
    dailyStartBalance = newBalance;
    streakCount = 0;
    pauseUntil = 0;
  }

  /**
   * Get current risk state
   */
  function state() {
    return {
      dailyStartBalance,
      streakCount,
      pauseUntil,
      pauseRemaining: Math.max(0, pauseUntil - Date.now()),
    };
  }

  return {
    calcQty,
    canTrade,
    onTradeClose,
    resetDaily,
    state,
  };
}
