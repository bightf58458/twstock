"""美股（全商品）收盤資料：Massive（原 Polygon.io）免費方案。

授權：Massive 免費方案是個人授權，資料只能自己看。所以美股資料不放在公開的 GitHub Pages，
而是由使用者「私人」儲存庫裡的 workflow 執行本程式，輸出到私人儲存庫的 usdata 分支，
網站切到美股時用使用者自己的同步金鑰讀取。

用法：MASSIVE_API_KEY=xxx python -m builder us --days 5 --out ../out --max-minutes 300
輸出：
  <out>/us/meta.json、quotes.json、screener.json、market.json、events.json
  <out>/us/index/<SPY|QQQ|DIA|SOXX>.json、<out>/us/stock/<代號>.json
資料庫：data/us.db（由 workflow 另外保存）
"""
import json
import logging
import os
import sqlite3
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

from .config import DATA_DIR
from .export import STRATEGIES, _dump, _screen, group_today

log = logging.getLogger(__name__)

API = os.getenv("MASSIVE_API_BASE", "https://api.massive.com")
DB_PATH = Path(os.getenv("US_DB_PATH", DATA_DIR / "us.db"))
ET = ZoneInfo("America/New_York")
MIN_GAP = 12.5           # 免費方案每分鐘 5 次 → 每次至少間隔 12.5 秒
KEEP_DAYS = 520          # 資料庫最多保留的交易日
INDEX_ETFS = [("SPY", "S&P 500"), ("QQQ", "Nasdaq 100"), ("DIA", "道瓊工業"), ("SOXX", "費城半導體")]
TECH = {"ma_bull", "kd_golden", "breakout", "above_ma60", "sunrise_d", "sunrise_w", "sunrise_m",
        "sunset_d", "sunset_w", "sunset_m", "needle", "ma20_up", "macd_zero"}
TYPE_NAME = {"CS": "普通股", "OS": "普通股", "ETF": "ETF", "ETN": "ETN", "ETV": "ETF", "ETS": "ETF", "ADRC": "ADR",
             "ADRP": "ADR", "ADRR": "ADR", "ADRW": "ADR", "GDR": "GDR", "PFD": "特別股", "WARRANT": "權證",
             "RIGHT": "認購權", "UNIT": "單位", "FUND": "基金", "SP": "結構型", "NYRS": "紐約登記股", "BOND": "債券"}

_conn = None
_last = 0.0
_deadline = None


# ---------------- 資料庫 ----------------

def conn():
    global _conn
    if _conn is None:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        _conn = sqlite3.connect(DB_PATH)
        _conn.row_factory = sqlite3.Row
        _conn.executescript("""
        CREATE TABLE IF NOT EXISTS tickers (code TEXT PRIMARY KEY, name TEXT, type TEXT, exch TEXT, updated TEXT);
        CREATE TABLE IF NOT EXISTS daily (code TEXT, date TEXT, o REAL, h REAL, l REAL, c REAL, v REAL, vw REAL,
                                          PRIMARY KEY (code, date));
        CREATE INDEX IF NOT EXISTS daily_date ON daily(date);
        CREATE TABLE IF NOT EXISTS days (date TEXT PRIMARY KEY, fetched_on TEXT, n INTEGER);
        CREATE TABLE IF NOT EXISTS splits (id TEXT PRIMARY KEY, code TEXT, date TEXT, sfrom REAL, sto REAL, applied_on TEXT);
        CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
        CREATE TABLE IF NOT EXISTS dividends (id TEXT PRIMARY KEY, code TEXT, ex TEXT, pay TEXT, cash REAL, kind TEXT);
        CREATE INDEX IF NOT EXISTS div_code ON dividends(code);
        CREATE TABLE IF NOT EXISTS tfigi (code TEXT PRIMARY KEY, cik TEXT, cfigi TEXT, sfigi TEXT);
        CREATE TABLE IF NOT EXISTS sic (code TEXT PRIMARY KEY, cik TEXT, sic INTEGER, sic_desc TEXT, updated TEXT);
        """)
    return _conn


def q(sql, args=()):
    return [dict(r) for r in conn().execute(sql, args)]


def meta_get(k, d=None):
    r = conn().execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
    return r[0] if r else d


def meta_set(k, v):
    conn().execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (k, str(v)))


def close():
    global _conn
    if _conn is not None:
        _conn.commit()
        _conn.close()
        _conn = None


# ---------------- API ----------------

def _key():
    k = os.getenv("MASSIVE_API_KEY", "").strip()
    if not k:
        raise SystemExit("沒有設定 MASSIVE_API_KEY：請到私人儲存庫 Settings → Secrets and variables → Actions 新增")
    return k


def get(url, params=None):
    """呼叫 Massive API：遵守每分鐘 5 次；429 時等 60 秒重試。"""
    global _last
    params = dict(params or {})
    params["apiKey"] = _key()
    for attempt in range(4):
        wait = MIN_GAP - (time.time() - _last)
        if wait > 0:
            time.sleep(wait)
        _last = time.time()
        r = requests.get(url if url.startswith("http") else API + url, params=params, timeout=60)
        if r.status_code == 429:
            log.warning("超過次數限制，等 60 秒後重試")
            time.sleep(60)
            continue
        if r.status_code == 403:
            return None  # 免費方案：當天的資料要等美東午夜後才開放
        r.raise_for_status()
        return r.json()
    raise RuntimeError(f"Massive API 一直回 429：{url}")


def time_left():
    return None if _deadline is None else max(0, (_deadline - time.time()) / 60)


def out_of_time():
    return _deadline is not None and time.time() > _deadline


def et_today():
    return datetime.now(ET).date()


# ---------------- 抓取 ----------------

def update_tickers(force=False):
    last = meta_get("tickers_at")
    no_figi = not q("SELECT 1 FROM tfigi LIMIT 1")
    if not force and not no_figi and last and (et_today() - date.fromisoformat(last)).days < 7:
        return
    log.info("更新美股代號清單…")
    rows, figi, url, params = [], [], "/v3/reference/tickers", {"market": "stocks", "active": "true", "limit": 1000, "sort": "ticker"}
    while url:
        js = get(url, params)
        if not js:
            break
        for t in js.get("results", []):
            rows.append((t["ticker"], t.get("name") or t["ticker"], t.get("type") or "", t.get("primary_exchange") or "", str(et_today())))
            figi.append((t["ticker"], t.get("cik") or "", t.get("composite_figi") or "", t.get("share_class_figi") or ""))
        url, params = js.get("next_url"), None
        if out_of_time():
            break
    if rows:
        conn().executemany("INSERT OR REPLACE INTO tickers VALUES (?,?,?,?,?)", rows)
        conn().executemany("INSERT OR REPLACE INTO tfigi VALUES (?,?,?,?)", figi)
        meta_set("tickers_at", et_today())
        conn().commit()
    log.info("代號清單 %d 檔", len(rows))


def fetch_day(d):
    js = get(f"/v2/aggs/grouped/locale/us/market/stocks/{d}", {"adjusted": "true"})
    if js is None:
        return None  # 還沒開放
    res = js.get("results") or []
    rows = [(r["T"], d, r.get("o"), r.get("h"), r.get("l"), r.get("c"), r.get("v"), r.get("vw")) for r in res if r.get("c")]
    conn().executemany("INSERT OR REPLACE INTO daily VALUES (?,?,?,?,?,?,?,?)", rows)
    conn().execute("INSERT OR REPLACE INTO days VALUES (?,?,?)", (d, str(et_today()), len(rows)))
    conn().commit()
    return len(rows)


def update_days(days):
    """補齊最近 days 個交易日（新到舊）。假日回傳 0 筆，記錄後不再重抓。"""
    have = {r["date"]: r["n"] for r in q("SELECT date, n FROM days")}
    d, got, tries = et_today() - timedelta(days=1), 0, 0
    while got < days and tries < days * 2 + 10:
        tries += 1
        if d.weekday() < 5:
            ds = str(d)
            if ds in have:
                got += 1 if have[ds] else 0
            else:
                if out_of_time():
                    log.warning("時間快到了，先停在 %s，下次執行會接著補", ds)
                    break
                n = fetch_day(ds)
                log.info("%s：%s 檔", ds, "尚未開放" if n is None else n)
                if n:
                    got += 1
        d -= timedelta(days=1)


def paged(url, params):
    """逐頁取回 results（next_url 分頁）。時間不夠時停下，回傳是否完整。"""
    out = []
    while url:
        js = get(url, params)
        if not js:
            return out, False
        out += js.get("results") or []
        url, params = js.get("next_url"), None
        if url and out_of_time():
            return out, False
    return out, True


def apply_splits():
    """拆股／合股：把拆股前（而且是在拆股前抓的）的價格與成交量調整成拆股後的基準。第一次往回抓兩年（記帳要用）。"""
    since = meta_get("splits_since") or str(et_today() - timedelta(days=750))
    res, complete = paged("/v3/reference/splits", {"execution_date.gte": since, "limit": 1000, "order": "asc", "sort": "execution_date"})
    done = {r["id"] for r in q("SELECT id FROM splits")}
    fetched = {r["date"]: r["fetched_on"] for r in q("SELECT date, fetched_on FROM days")}
    n = 0
    for s in res:
        sid = s.get("id") or f'{s["ticker"]}:{s["execution_date"]}'
        ex, sf, st = s["execution_date"], s.get("split_from") or 1, s.get("split_to") or 1
        if sid in done or not sf or not st or ex > str(et_today()):
            continue
        f = sf / st
        stale = [d for d, on in fetched.items() if d < ex and (on or "") < ex]
        for chunk in range(0, len(stale), 500):
            part = stale[chunk:chunk + 500]
            conn().execute(f"UPDATE daily SET o=o*?, h=h*?, l=l*?, c=c*?, vw=vw*?, v=v/? WHERE code=? AND date IN ({','.join('?' * len(part))})",
                           (f, f, f, f, f, f, s["ticker"], *part))
        conn().execute("INSERT OR REPLACE INTO splits VALUES (?,?,?,?,?,?)", (sid, s["ticker"], ex, sf, st, str(et_today())))
        n += 1
    if complete:
        meta_set("splits_since", str(et_today() - timedelta(days=7)))
    conn().commit()
    if n:
        log.info("調整 %d 筆拆股／合股", n)


def update_dividends():
    """配息（現金股利、資本利得分配）：第一次往回抓兩年，之後每次從上次往前 10 天開始補。"""
    since = meta_get("div_since") or str(et_today() - timedelta(days=750))
    res, complete = paged("/v3/reference/dividends", {"ex_dividend_date.gte": since, "limit": 1000, "order": "asc", "sort": "ex_dividend_date"})
    rows = [(d.get("id") or f'{d["ticker"]}:{d["ex_dividend_date"]}:{d.get("dividend_type")}', d["ticker"], d["ex_dividend_date"],
             d.get("pay_date") or "", d.get("cash_amount") or 0, d.get("dividend_type") or "") for d in res if d.get("ticker") and d.get("ex_dividend_date")]
    conn().executemany("INSERT OR REPLACE INTO dividends VALUES (?,?,?,?,?,?)", rows)
    if complete:
        meta_set("div_since", str(et_today() - timedelta(days=10)))
    elif rows:
        meta_set("div_since", max(r[2] for r in rows))  # 下次從抓到的地方接著補
    conn().commit()
    log.info("配息 %d 筆（自 %s）", len(rows), since)


# ---------------- 族群：SEC 產業代碼（SIC） ----------------
# SEC EDGAR 是美國政府公開資料，可自由使用；需要在 User-Agent 註明聯絡方式，且每秒不超過 10 次
SEC_GAP = 0.15
_sec_last = 0.0


def _sec(url):
    global _sec_last
    ua = "twstock-personal-research " + (os.getenv("SEC_CONTACT", "").strip() or "bightf58458@users.noreply.github.com")
    for attempt in range(3):
        wait = SEC_GAP - (time.time() - _sec_last)
        if wait > 0:
            time.sleep(wait)
        _sec_last = time.time()
        r = requests.get(url, headers={"User-Agent": ua, "Accept-Encoding": "gzip, deflate"}, timeout=120)
        if r.status_code == 429:  # 超過每秒 10 次：等一下再試
            time.sleep(10 * (attempt + 1))
            continue
        if r.status_code == 404:
            return None
        r.raise_for_status()
        return r
    raise RuntimeError(f"SEC 一直回 429：{url}")


def sec_get(url):
    r = _sec(url)
    return r.json() if r is not None else None


def sec_text(url):
    r = _sec(url)
    return r.text if r is not None else None


def sec_bytes(url):
    r = _sec(url)
    return r.content if r is not None else None


def update_sic(max_new=4000, budget_min=40):
    """補齊（或每 180 天更新）普通股與 ADR 的產業代碼。依最近成交值由大到小，時間不夠下次接著補。"""
    stop = time.time() + budget_min * 60
    try:
        js = sec_get("https://www.sec.gov/files/company_tickers.json")
    except Exception as e:  # noqa: BLE001
        log.warning("讀不到 SEC 代號對照表，這次略過族群：%s", e)
        return
    cik_of = {v["ticker"].upper().replace("-", "."): str(v["cik_str"]).zfill(10) for v in (js or {}).values()}
    old = str(et_today() - timedelta(days=180))
    have = {r["code"]: r for r in q("SELECT code, updated FROM sic")}
    latest = (q("SELECT MAX(date) d FROM days WHERE n>0") or [{}])[0].get("d")
    todo = [r["code"] for r in q("""SELECT d.code FROM daily d JOIN tickers t ON t.code=d.code
                                    WHERE d.date=? AND t.type IN ('CS','OS','ADRC','ADRP','ADRR','NYRS')
                                    ORDER BY d.c*d.v DESC""", (latest,))] if latest else []
    todo = [c for c in todo if (c not in have or (have[c]["updated"] or "") < old) and c.replace("/", ".") in cik_of][:max_new]
    by_cik, n = {}, 0
    for code in todo:
        if time.time() > stop or out_of_time():
            log.info("族群：時間到，先補到這裡（剩 %d 檔下次補）", len(todo) - n)
            break
        cik = cik_of[code.replace("/", ".")]
        if cik not in by_cik:
            try:
                sub = sec_get(f"https://data.sec.gov/submissions/CIK{cik}.json") or {}
            except Exception as e:  # noqa: BLE001
                log.warning("SEC %s 讀取失敗：%s", code, e)
                continue
            by_cik[cik] = (int(sub["sic"]) if str(sub.get("sic") or "").isdigit() else None, sub.get("sicDescription") or "")
        sic, desc = by_cik[cik]
        conn().execute("INSERT OR REPLACE INTO sic VALUES (?,?,?,?,?)", (code, cik, sic, desc, str(et_today())))
        n += 1
        if n % 200 == 0:
            conn().commit()
    conn().commit()
    log.info("族群：更新 %d 檔產業代碼", n)


# SIC 產業代碼 → 中文族群（依代碼區間；先比對較細的區間）
SIC_GROUPS = [
    ((2830, 2836), "製藥與生技"), ((3570, 3579), "電腦與周邊"), ((3674, 3674), "半導體"), ((3670, 3679), "電子零組件"),
    ((3661, 3669), "通訊設備"), ((3711, 3716), "汽車與零組件"), ((3714, 3714), "汽車與零組件"), ((3720, 3729), "航太國防"),
    ((3760, 3769), "航太國防"), ((3812, 3812), "航太國防"), ((3841, 3851), "醫療器材"), ((3820, 3829), "精密儀器"),
    ((7370, 7379), "軟體與網路"), ((6770, 6770), "SPAC"), ((6798, 6798), "REITs"), ((6020, 6036), "銀行"),
    ((6000, 6099), "銀行"), ((6100, 6199), "金融服務"), ((6200, 6299), "證券與資產管理"), ((6300, 6411), "保險"),
    ((6500, 6553), "不動產"), ((6700, 6799), "投資控股"), ((5800, 5899), "餐飲"), ((4500, 4599), "航空"),
    ((1300, 1399), "石油天然氣"), ((2900, 2999), "石油天然氣"), ((4900, 4999), "公用事業"), ((4800, 4899), "通訊電信"),
    ((4000, 4799), "運輸物流"), ((100, 999), "農林漁牧"), ((1000, 1299), "礦業"), ((1400, 1499), "礦業"),
    ((1500, 1799), "營建"), ((2000, 2099), "食品飲料"), ((2100, 2199), "菸草"), ((2200, 2399), "紡織成衣"),
    ((2400, 2699), "木材造紙"), ((2700, 2799), "出版媒體"), ((2800, 2899), "化學"), ((3000, 3099), "橡膠塑膠"),
    ((3100, 3199), "紡織成衣"), ((3200, 3299), "建材"), ((3300, 3399), "鋼鐵金屬"), ((3400, 3499), "金屬製品"),
    ((3500, 3599), "機械設備"), ((3600, 3699), "電機電子"), ((3700, 3799), "運輸設備"), ((3800, 3899), "精密儀器"),
    ((3900, 3999), "其他製造"), ((5000, 5199), "批發"), ((5200, 5999), "零售"), ((7000, 7099), "旅館"),
    ((7200, 7299), "個人服務"), ((7300, 7369), "商業服務"), ((7380, 7399), "商業服務"), ((7500, 7599), "汽車服務"),
    ((7800, 7999), "娛樂與休閒"), ((8000, 8099), "醫療服務"), ((8200, 8299), "教育"), ((8700, 8799), "工程與顧問"),
]
ETF_TYPES = {"ETF", "ETN", "ETV", "ETS", "FUND"}


def sic_group(sic):
    if not sic:
        return None
    for (a, b), g in SIC_GROUPS:
        if a <= sic <= b:
            return g
    return None


def prune():
    ds = [r["date"] for r in q("SELECT date FROM days WHERE n>0 ORDER BY date DESC LIMIT 1 OFFSET ?", (KEEP_DAYS,))]
    if ds:
        conn().execute("DELETE FROM daily WHERE date<=?", (ds[0],))
        conn().execute("DELETE FROM days WHERE date<=?", (ds[0],))
        conn().commit()


def run(days=5, max_minutes=None):
    global _deadline
    _deadline = time.time() + max_minutes * 60 if max_minutes else None
    conn()
    update_tickers()
    update_days(days)
    for step in (apply_splits, update_dividends, update_sic):
        if out_of_time():
            break
        try:
            step()
        except Exception as e:  # noqa: BLE001  單一步驟失敗不影響收盤資料
            log.warning("%s 失敗：%s", step.__name__, e)
    prune()
    # 籌碼、基本面、重大訊息
    from . import us_extra
    us_extra.run(time_left())


# ---------------- 匯出（格式與台股相同，前端共用） ----------------

def _k(v):
    """成交量：股 → 千股"""
    if v is None:
        return None
    x = v / 1000
    return round(x) if x >= 100 else round(x, 1)


def export(out: Path):
    base = Path(out) / "us"
    latest = (q("SELECT MAX(date) d FROM days WHERE n>0") or [{}])[0].get("d")
    if not latest:
        log.warning("美股資料庫沒有資料，略過匯出")
        return
    from . import us_extra
    names = {r["code"]: r for r in q("SELECT * FROM tickers")}
    live = [r["code"] for r in q("SELECT code FROM daily WHERE date=?", (latest,))]
    try:
        extra = us_extra.prepare(latest, live)
    except Exception as e:  # noqa: BLE001
        log.warning("整理籌碼與重大訊息失敗：%s", e)
        extra = {}
    sics = {r["code"]: r for r in q("SELECT code, sic, sic_desc FROM sic")}
    since = str(date.fromisoformat(latest) - timedelta(days=750))
    divs, splits = {}, {}
    for r in q("SELECT code, ex, pay, SUM(cash) cash FROM dividends WHERE ex>=? AND cash>0 GROUP BY code, ex ORDER BY ex", (since,)):
        divs.setdefault(r["code"], []).append([r["ex"], round(r["cash"], 6), 0, r["pay"]])
    for r in q("SELECT code, date, sfrom, sto FROM splits WHERE date>=? ORDER BY date", (since,)):
        splits.setdefault(r["code"], []).append([r["date"], r["sfrom"], r["sto"]])

    def group_of(code, t):
        if (t.get("type") or "") in ETF_TYPES:
            return "ETF"
        return sic_group((sics.get(code) or {}).get("sic"))
    dates = [r["date"] for r in q("SELECT date FROM days WHERE n>0 ORDER BY date")]
    stock_dir = base / "stock"
    stock_dir.mkdir(parents=True, exist_ok=True)
    quotes, screen, cur, buf = {}, {k: [] for k in TECH}, None, []
    breadth = {"market": "us", "up": 0, "down": 0, "flat": 0}

    def flush(code, rows):
        if not rows or rows[-1][0] != latest:
            return
        t = names.get(code, {})
        name, typ = t.get("name") or code, TYPE_NAME.get(t.get("type") or "", t.get("type") or "")
        g = group_of(code, t)
        tags = [g] if g else []
        _dump(stock_dir / f"{code.replace('/', '_')}.json", {
            "info": {"code": code, "name": name, "market": "us", "industry": g or typ, "type": typ, "tags": tags, "exch": t.get("exch") or "",
                     "sic": (sics.get(code) or {}).get("sic_desc") or ""},
            "cols": ["d", "o", "h", "l", "c", "chg", "v", "amt"], "rows": rows, "div": divs.get(code, []), "splits": splits.get(code, []), "ev": (extra.get(code) or {}).get("ev", [])})
        last = rows[-1]
        prev = last[4] - (last[5] or 0)
        pct = round((last[5] or 0) / prev * 100, 2) if prev else 0
        quotes[code] = [name, "us", g or typ, last[4], last[5], pct, last[6], last[7], tags]
        breadth["up" if (last[5] or 0) > 0 else "down" if (last[5] or 0) < 0 else "flat"] += 1
        padded = [r + [None] * 18 for r in rows]  # 補成台股 26 欄，沿用同一套技術面選股
        for k, (score, vals) in _screen(code, name, padded, []).items():
            if k in TECH:
                screen[k].append((score, [code, name, last[4], pct] + vals))

    sql = "SELECT code, date, o, h, l, c, v, vw FROM daily WHERE date>=? ORDER BY code, date"
    for r in conn().execute(sql, (dates[max(0, len(dates) - 500)],)):
        if r["code"] != cur:
            flush(cur, buf)
            cur, buf = r["code"], []
        pc = buf[-1][4] if buf else None
        c = round(r["c"], 4)
        buf.append([r["date"], round(r["o"], 4), round(r["h"], 4), round(r["l"], 4), c,
                    None if pc is None else round(c - pc, 4), _k(r["v"]), int((r["vw"] or r["c"]) * (r["v"] or 0))])
    flush(cur, buf)
    log.info("匯出美股 %d 檔", len(quotes))

    _dump(base / "quotes.json", {"date": latest, "cols": ["name", "market", "industry", "close", "chg", "pct", "vol", "amt", "tags"], "data": quotes})
    try:
        more = us_extra.export(base, quotes, extra, latest)
    except Exception as e:  # noqa: BLE001
        log.warning("匯出籌碼與重大訊息失敗：%s", e)
        more = []
    _dump(base / "screener.json", {"date": latest, "strategies": [
        {"id": k, "name": nm, "desc": desc, "cols": ["代號", "名稱", "收盤", "漲跌%"] + [c.replace("(張)", "(千股)") for c in cols],
         "rows": [x[1] for x in sorted(screen[k], key=lambda t: -t[0])[:100]]} for k, nm, desc, cols in STRATEGIES if k in TECH] + more})

    # 大盤：以四檔指數 ETF 代表
    idx = {}
    for code, label in INDEX_ETFS:
        rows = q("SELECT date, o, h, l, c, v, vw FROM daily WHERE code=? ORDER BY date", (code,))
        if not rows:
            continue
        _dump(base / "index" / f"{code}.json", {"name": label, "cols": ["d", "o", "h", "l", "c", "amt", "mbal", "fi", "it"],
                                               "rows": [[r["date"], r["o"], r["h"], r["l"], r["c"], int((r["vw"] or r["c"]) * (r["v"] or 0)), None, None, None] for r in rows]})
        c, p = rows[-1]["c"], (rows[-2]["c"] if len(rows) > 1 else None)
        idx[code] = {"name": label, "date": rows[-1]["date"], "open": rows[-1]["o"], "high": rows[-1]["h"], "low": rows[-1]["l"], "close": c,
                     "change": round(c - p, 2) if p else None, "change_pct": round((c - p) / p * 100, 2) if p else None}

    kind = {k: TYPE_NAME.get((names.get(k) or {}).get("type") or "", "") for k in quotes}
    liquid = [(k, v) for k, v in quotes.items() if (v[6] or 0) >= 1000 and (v[3] or 0) >= 1 and kind[k] in ("普通股", "ADR", "ETF")]
    lst = lambda arr, val: [[k, v[0], v[3], v[5], val(v)] for k, v in arr[:30]]  # noqa: E731
    ranks = {
        "gainers": lst(sorted(liquid, key=lambda x: -x[1][5]), lambda v: v[6]),
        "losers": lst(sorted(liquid, key=lambda x: x[1][5]), lambda v: v[6]),
        "volume": lst(sorted(quotes.items(), key=lambda x: -(x[1][6] or 0)), lambda v: v[6]),
        "amount": lst(sorted(quotes.items(), key=lambda x: -(x[1][7] or 0)), lambda v: round((v[7] or 0) / 1e8, 2)),
    }
    total_amt = sum(v[7] or 0 for v in quotes.values())
    _dump(base / "market.json", {"us": True, "date": latest, "indices": idx, "breadth": [breadth], "ranks": ranks,
                                 "market": {"amount": total_amt}, "sectors": [], "inst_totals": [], "inst_date": None,
                                 "limits": None, "sector_perf": None,
                                 "tag_sectors": [dict(x, main=True) for x in group_today(quotes, lambda c: quotes[c][8])]})
    if not (base / "events.json").exists():  # 重大訊息匯出失敗時的空檔
        _dump(base / "events.json", {"general": [], "stocks": {}})
    _dump(base / "meta.json", {"updated": datetime.now(ZoneInfo("Asia/Taipei")).isoformat(timespec="minutes"), "latest": latest,
                               "stocks": len(quotes), "market": "us"})
