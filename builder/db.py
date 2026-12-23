"""SQLite 儲存層。每日資料放在一張寬表 daily，各來源只更新自己的欄位。"""
import sqlite3

from .config import DB_PATH

DAILY_COLS = [
    "open", "high", "low", "close", "change", "volume", "amount", "trades",
    "foreign_net", "trust_net", "dealer_net", "total_net",
    "margin_buy", "margin_sell", "margin_bal", "short_buy", "short_sell", "short_bal", "offset",
    "issued_shares", "qfii_shares", "qfii_pct", "sbl_sell", "sbl_bal", "dt_volume", "pe", "pb", "dy",
    "margin_limit",
]

SCHEMA = f"""
CREATE TABLE IF NOT EXISTS stocks (code TEXT PRIMARY KEY, name TEXT, market TEXT, industry TEXT);
CREATE TABLE IF NOT EXISTS daily (code TEXT, date TEXT, {", ".join(c + " REAL" for c in DAILY_COLS)}, PRIMARY KEY (code, date));
CREATE INDEX IF NOT EXISTS ix_daily_date ON daily(date);
CREATE TABLE IF NOT EXISTS holding (code TEXT, date TEXT, level INTEGER, holders INTEGER, shares INTEGER, pct REAL,
  PRIMARY KEY (code, date, level));
CREATE TABLE IF NOT EXISTS index_daily (idx TEXT, date TEXT, open REAL, high REAL, low REAL, close REAL, PRIMARY KEY (idx, date));
CREATE TABLE IF NOT EXISTS market_daily (date TEXT PRIMARY KEY, volume INTEGER, amount INTEGER, trades INTEGER,
  dt_ratio_twse REAL, dt_ratio_tpex REAL);
CREATE TABLE IF NOT EXISTS inst_totals (date TEXT, name TEXT, buy INTEGER, sell INTEGER, net INTEGER, PRIMARY KEY (date, name));
CREATE TABLE IF NOT EXISTS revenue (code TEXT, ym TEXT, revenue INTEGER, mom REAL, yoy REAL, cum_revenue INTEGER, cum_yoy REAL,
  note TEXT, PRIMARY KEY (code, ym));
CREATE TABLE IF NOT EXISTS fetched (key TEXT PRIMARY KEY, at TEXT);
CREATE TABLE IF NOT EXISTS events (date TEXT, kind TEXT, code TEXT, title TEXT, detail TEXT, PRIMARY KEY (date, kind, code, title));
CREATE TABLE IF NOT EXISTS holidays (date TEXT PRIMARY KEY, name TEXT);
CREATE TABLE IF NOT EXISTS tags (code TEXT, tag TEXT, PRIMARY KEY (code, tag));
CREATE TABLE IF NOT EXISTS fin (code TEXT, y INTEGER, q INTEGER, rev REAL, gp REAL, op REAL, ni REAL, eps REAL, PRIMARY KEY (code, y, q));
CREATE TABLE IF NOT EXISTS dividends (code TEXT, date TEXT, cash REAL, stock REAL, src TEXT, PRIMARY KEY (code, date));
"""

_conn = None


def conn():
    global _conn
    if _conn is None:
        _conn = sqlite3.connect(DB_PATH)
        _conn.row_factory = sqlite3.Row
        _conn.execute("PRAGMA journal_mode=WAL")
        _conn.execute("PRAGMA synchronous=NORMAL")
    return _conn


def close():
    global _conn
    if _conn is not None:
        _conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        _conn.close()
        _conn = None


def init():
    conn().executescript(SCHEMA)
    # 舊資料庫升級：補上新增的欄位
    have = {r[1] for r in conn().execute("PRAGMA table_info(daily)")}
    for c in DAILY_COLS:
        if c not in have:
            conn().execute(f"ALTER TABLE daily ADD COLUMN {c} REAL")
    conn().commit()


def q(sql, args=()):
    return [dict(r) for r in conn().execute(sql, args).fetchall()]


def one(sql, args=()):
    r = conn().execute(sql, args).fetchone()
    return dict(r) if r else None


def upsert(table, rows, cols):
    if not rows:
        return 0
    sql = f"INSERT OR REPLACE INTO {table} ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})"
    conn().executemany(sql, [tuple(r.get(c) for c in cols) for r in rows])
    conn().commit()
    return len(rows)


def merge_daily(rows, date, cols):
    """只更新 daily 表中指定欄位（其他來源的欄位保留）。"""
    if not rows:
        return 0
    allc = ["code", "date"] + cols
    sql = (f"INSERT INTO daily ({','.join(allc)}) VALUES ({','.join('?' * len(allc))}) "
           f"ON CONFLICT(code, date) DO UPDATE SET {', '.join(f'{c}=excluded.{c}' for c in cols)}")
    conn().executemany(sql, [tuple([r["code"], str(date)] + [r.get(c) for c in cols]) for r in rows])
    conn().commit()
    return len(rows)


def mark(key, at):
    upsert("fetched", [{"key": key, "at": at}], ["key", "at"])


def fetched_at(key):
    r = one("SELECT at FROM fetched WHERE key=?", (key,))
    return r["at"] if r else None
