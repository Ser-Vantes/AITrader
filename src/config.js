import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

dotenv.config({ path: join(__dirname, '../.env') });

console.log('Dotenv loaded from:', join(__dirname, '../.env'));
console.log('process.env.API_KEY:', process.env.API_KEY);
console.log('process.env.API_SECRET:', process.env.API_SECRET ? 'EXISTS' : 'MISSING');

const num = (k, d) => process.env[k] ? Number(process.env[k]) : d;

export const config = {
  apiKey: process.env.API_KEY,
  apiSecret: process.env.API_SECRET,
  symbol: process.env.SYMBOL || 'BTC/USDT',
  marketType: process.env.MARKET_TYPE || 'future',
  leverage: num('LEVERAGE', 50),
  marginMode: process.env.MARGIN_MODE || 'cross',
  paper: (process.env.PAPER ?? '1') === '1',
  discordWebhook: process.env.DISCORD_WEBHOOK_URL || '',
  dbPath: process.env.DB_PATH || './data/trades.sqlite',
  riskPerTrade: num('RISK_PER_TRADE', 0.005),
  dailyDrawdownLimit: num('DAILY_DRAWDOWN_LIMIT', 0.01),
  maxLossesInRow: num('MAX_LOSSES_IN_ROW', 3),
  pauseMinutesAfterStreak: num('PAUSE_MINUTES_AFTER_LOSS_STREAK', 60),
  session1: process.env.SESSION_1,
  session2: process.env.SESSION_2,
  abs: {
    windowSec: num('ABS_WINDOW_SEC', 8),
    sellNotional: num('ABS_SELL_NOTIONAL', 250000),
    maxNewLowTicks: num('ABS_MAX_NEWLOW_TICKS', 2),
  },
  imb: {
    windowSec: num('IMB_WINDOW_SEC', 6),
    ratio: num('IMB_RATIO', 3),
    minBuyNotional: num('IMB_MIN_BUY_NOTIONAL', 200000),
  },
  stopUsdMin: num('STOP_USD_MIN', 8),
  stopUsdMax: num('STOP_USD_MAX', 25),
  tpR: num('TP_R_MULT', 1.8),
  levelTolUsd: num('LEVEL_TOL_USD', 15),
  asiaRange: process.env.ASIA_RANGE || '00:00-08:00',
  vwapPocBucketUsd: num('VWAP_POC_BUCKET_USD', 5),
  levelsRefreshMinute: num('LEVELS_REFRESH_MINUTE', 1),
  regime: {
    windowSec: num('REG_WINDOW_SEC', 120),
    minVol: num('REG_MIN_VOL', 0.00025),
    minEffTrend: num('REG_MIN_EFF_TREND', 0.35),
    maxEffChop: num('REG_MAX_EFF_CHOP', 0.18),
    minSlopeZ: num('REG_MIN_SLOPE_Z', 0.9),
  },
};

console.log('Config loaded:', {
  apiKey: config.apiKey ? `${config.apiKey.substring(0, 10)}...` : 'MISSING',
  apiSecret: config.apiSecret ? `${config.apiSecret.substring(0, 10)}...` : 'MISSING',
  symbol: config.symbol,
  paper: config.paper
});
