import initSqlJs from 'sql.js';
import fs from 'fs';
import { config } from '../config.js';

let SQL = null;
let db = null;

export async function openDb() {
  if (db) return db;
  
  if (!SQL) {
    SQL = await initSqlJs();
  }
  
  if (!fs.existsSync('./data')) {
    fs.mkdirSync('./data', { recursive: true });
  }
  
  if (fs.existsSync(config.dbPath)) {
    const buffer = fs.readFileSync(config.dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }
  
  return db;
}

export function saveDb() {
  if (db) {
    const data = db.export();
    fs.writeFileSync(config.dbPath, data);
  }
}
