import { openDb, saveDb } from './db.js';
import fs from 'fs';

const TZ = 'Europe/Zaporozhye';

function tzDayStartUtcTs(ts = Date.now()) {
  // Build a stable "day start" key using the TZ date (00:00 of that date in UTC).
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

export async function makeRepo() {
  const db = await openDb();
  const migrations = fs.readFileSync(new URL('./migrations.sql', import.meta.url), 'utf8');
  db.run(migrations);
  saveDb();

  function lastInsertId() {
    const result = db.exec('SELECT last_insert_rowid() as id');
    return result?.[0]?.values?.[0]?.[0] ?? null;
  }

  return {
    openTrade: (t) => {
      db.run(
        `INSERT INTO trades
          (ts_open, symbol, side, qty, entry, stop, tp, status, meta)
         VALUES
          (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          t.ts_open,
          t.symbol,
          t.side,
          t.qty,
          t.entry,
          t.stop,
          t.tp,
          t.status ?? 'OPEN',
          JSON.stringify(t.meta ?? {}),
        ]
      );
      saveDb();
      return lastInsertId();
    },

    finishTrade: (t) => {
      db.run(
        `UPDATE trades SET
          ts_close = ?,
          exit     = ?,
          pnl      = ?,
          status   = ?,
          meta     = ?
         WHERE id = ?`,
        [
          t.ts_close,
          t.exit,
          t.pnl,
          t.status,
          JSON.stringify(t.meta ?? {}),
          t.id,
        ]
      );
      saveDb();
    },

    // Realized PnL for current TZ-day (sum of closed trades pnl)
    pnlToday: (ts = Date.now()) => {
      const start = tzDayStartUtcTs(ts);
      // Use COALESCE for sql.js compatibility (IFNULL not supported)
      const res = db.exec(
        `SELECT COALESCE(SUM(pnl), 0) AS s
         FROM trades
         WHERE ts_open >= ${start}
           AND status = 'CLOSED'`
      );
      const s = res?.[0]?.values?.[0]?.[0];
      return Number(s ?? 0);
    },
  };
}
