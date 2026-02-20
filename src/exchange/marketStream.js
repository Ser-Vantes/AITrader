// src/exchange/marketStream.js
// Market data stream wrapper for WebSocket feeds

export function makeMarketStream(ws, symbol) {
  let tickerCache = null;

  /**
   * Get latest ticker data
   * @returns {Promise<{last: number, bid: number, ask: number, volume: number}>}
   */
  async function ticker() {
    if (tickerCache) return tickerCache;
    
    try {
      const result = await ws.watchTicker(symbol);
      if (result) {
        tickerCache = {
          last: result.last,
          bid: result.bid,
          ask: result.ask,
          volume: result.baseVolume,
          timestamp: result.timestamp,
        };
      }
      return tickerCache;
    } catch (e) {
      console.error('ticker error:', e.message);
      return tickerCache;
    }
  }

  // Generator that yields trades from the WebSocket stream
  // CCXT Pro returns trades as arrays from watchTrades
  async function* tradeGenerator() {
    while (true) {
      try {
        // watchTrades returns an array of trades
        const trades = await ws.watchTrades(symbol);
        
        if (trades && Array.isArray(trades)) {
          for (const t of trades) {
            yield {
              price: Number(t.price),
              amount: Number(t.amount ?? t.quantity ?? t.volume ?? 0),
              timestamp: t.timestamp ?? Date.now(),
              side: t.side ?? null,
            };
          }
        }
      } catch (e) {
        console.error('[marketStream] tradeGenerator error:', e.message);
        // Wait before retrying to avoid tight loop on error
        await new Promise(r => setTimeout(r, 2000));
      }
    }
  }

  /**
   * Legacy: async iterator interface (may not work with all CCXT versions)
   */
  function trades() {
    return tradeGenerator();
  }

  /**
   * Get order book (if supported)
   */
  async function orderBook(depth = 20) {
    try {
      const ob = await ws.watchOrderBook(symbol, depth);
      return ob;
    } catch (e) {
      console.error('orderBook error:', e.message);
      return null;
    }
  }

  /**
   * Clear cache (call at day rollover)
   */
  function reset() {
    tickerCache = null;
  }

  return {
    ticker,
    trades,
    tradeGenerator,
    orderBook,
    reset,
  };
}
