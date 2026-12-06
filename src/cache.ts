/**
 * Daily cache for raw TradingView data.
 *
 * Stores FetchResult per symbol per date in a SQLite DB.
 * Same symbol+date = cache hit, skip WebSocket entirely.
 */

import { Database } from "bun:sqlite";
import type { FetchResult } from "./types";

const DB_PATH = import.meta.dir + "/../data/cache.db";

let db: Database | null = null;

function getDb(): Database {
  if (!db) {
    const { mkdirSync } = require("fs");
    mkdirSync(import.meta.dir + "/../data", { recursive: true });
    db = new Database(DB_PATH);
    db.run("PRAGMA journal_mode=WAL");
    db.run(`
      CREATE TABLE IF NOT EXISTS fetch_cache (
        symbol TEXT NOT NULL,
        date TEXT NOT NULL,
        data TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now')),
        PRIMARY KEY (symbol, date)
      )
    `);
  }
  return db;
}

function today(): string {
  // IST date (UTC+5:30)
  const now = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
}

export function getCached(symbol: string): FetchResult | null {
  const d = getDb();
  const row = d.query("SELECT data FROM fetch_cache WHERE symbol = ? AND date = ?")
    .get(symbol, today()) as { data: string } | null;
  if (!row) return null;
  return JSON.parse(row.data);
}

export function setCached(symbol: string, data: FetchResult): void {
  const d = getDb();
  d.run(
    "INSERT OR REPLACE INTO fetch_cache (symbol, date, data) VALUES (?, ?, ?)",
    [symbol, today(), JSON.stringify(data)]
  );
}

export function getCachedCount(): number {
  const d = getDb();
  const row = d.query("SELECT COUNT(*) as n FROM fetch_cache WHERE date = ?")
    .get(today()) as { n: number };
  return row.n;
}

export function clearOldCache(keepDays = 3): number {
  const d = getDb();
  const cutoff = new Date(Date.now() - keepDays * 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 10);
  const result = d.run("DELETE FROM fetch_cache WHERE date < ?", [cutoff]);
  return result.changes;
}

export function closeCache(): void {
  db?.close();
  db = null;
}
