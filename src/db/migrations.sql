CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY,
  ts_open INTEGER,
  ts_close INTEGER,
  symbol TEXT,
  side TEXT,
  qty REAL,
  entry REAL,
  stop REAL,
  tp REAL,
  exit REAL,
  pnl REAL,
  status TEXT,
  meta TEXT
);
