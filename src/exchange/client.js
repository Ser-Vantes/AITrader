import ccxt from 'ccxt';
import { config } from '../config.js';

let rest = null;
let ws = null;

// Create REST client (CCXT)
export function makeClientREST() {
  const client = new ccxt.binance({
    apiKey: config.apiKey,
    secret: config.apiSecret,
    enableRateLimit: true,
    options: {
      defaultType: config.marketType || 'future',
      adjustForTimeDifference: true,
    },
  });
  return client;
}

// Sync time difference with Binance server
export async function syncTime(client) {
  try {
    const timeDiff = await client.loadTimeDifference();
    console.log(`[TIME] Synced with Binance, offset: ${timeDiff}ms`);
    return timeDiff;
  } catch (e) {
    console.error('[TIME] Failed to sync time:', e.message);
    throw e;
  }
}

// Sync time for WebSocket client using REST client as reference
export async function syncWsTime(wsClient, restClient) {
  try {
    // Use the REST client's time offset for the WS client
    if (restClient && restClient.timeDiff != null) {
      wsClient.timeDiff = restClient.timeDiff;
      console.log(`[TIME] WS client synced with REST offset: ${restClient.timeDiff}ms`);
      return restClient.timeDiff;
    }
    // Fallback: sync directly
    return await syncTime(wsClient);
  } catch (e) {
    console.error('[TIME] Failed to sync WS time:', e.message);
    throw e;
  }
}

// Create WebSocket client (CCXT Pro)
export function makeClientWS() {
  return new ccxt.pro.binance({
    apiKey: config.apiKey,
    secret: config.apiSecret,
    enableRateLimit: true,
    options: {
      defaultType: config.marketType || 'future',
      adjustForTimeDifference: true,
    },
  });
}

// Legacy: Get cached clients (for backward compatibility)
// Prefer using makeClientWS and syncWsTime separately for proper time sync
export function getClients() {
  if (!rest) rest = makeClientREST();
  if (!ws) ws = makeClientWS();
  return { rest, ws };
}
