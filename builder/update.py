"""抓取資料寫入 SQLite。每個來源抓成功才標記，失敗的下次自動重試。"""
import logging
import time
from datetime import datetime, timedelta

from . import db
from .config import DIV_DETAIL_PER_RUN, DIV_FROM_YEAR, FIN_FROM_YEAR, KEEP_DAYS, REVENUE_MONTHS, TDCC_BACKFILL_SECONDS, TDCC_WEEKS
from .scrapers import dividends, events, financials, ictpex, isin, mops, tdcc, tpex, twse
from .utils import is_listed_code, months_back, now, today

log = logging.getLogger("twstock.update")
errors: list[str] = []

PX = ["open", "high", "low", "close", "change", "volume", "amount", "trades"]
INST = ["foreign_net", "trust_net", "dealer_net", "total_net"]
MARGIN = ["margin_buy", "margin_sell", "margin_bal", "margin_limit", "short_buy", "short_sell", "short_bal", "offset"]
QFII = ["issued_shares", "qfii_shares", "qfii_pct"]
SBL = ["sbl_sell", "sbl_bal"]
VAL = ["pe", "pb", "dy"]


# 整體時間上限：GitHub Actions 有 340 分鐘的硬上限，超過會被強制中止、網站也不會部署。
# 這裡預留時間給「保存資料庫、匯出、部署」，時間快到就停止抓取，沒抓完的下次執行自動接續。
_DEADLINE = None


def time_left():
    return None if _DEADLINE is None else _DEADLINE - time.time()


def out_of_time(margin=0):
    left = time_left()
    return left is not None and left <= margin


def _ts():
    return now().isoformat(timespec="seconds")


def _err(msg):
    log.warning(msg)
    errors.append(msg)


# ---------------- 儲存函式 ----------------

def _save_px(market):
    def save(rows, d):
        rows = [r for r in rows if r.get("close") is not None]
        db.merge_daily(rows, d, PX)
        db.conn().executemany(
            "INSERT INTO stocks (code, name, market) VALUES (?,?,?) "
            "ON CONFLICT(code) DO UPDATE SET name=excluded.name, market=excluded.market",
            [(r["code"], r["name"], market) for r in rows])
        db.conn().commit()
    return save


def _save_inst(rows, d):
    db.merge_daily([{"code": r["code"], "foreign_net": r["foreign"], "trust_net": r["trust"],
                     "dealer_net": r["dealer"], "total_net": r["total"]} for r in rows], d, INST)


def _cols(cols):
    return lambda rows, d: db.merge_daily(rows, d, cols)


def _save_totals(rows, d):
    for r in rows:
        r["date"] = str(d)
    db.upsert("inst_totals", rows, ["date", "name", "buy", "sell", "net"])


def _dt(market):
    col = f"dt_ratio_{market}"

    def fetch(d):
        mod = twse if market == "twse" else tpex
        rows, ratio = mod.daytrade(d)
        if rows and ratio is not None:
            db.conn().execute(f"INSERT INTO market_daily (date, {col}) VALUES (?, ?) "
                              f"ON CONFLICT(date) DO UPDATE SET {col}=excluded.{col}", (str(d), ratio))
            db.conn().commit()
        return rows
    return fetch


JOBS = [
    ("px:twse", twse.daily_quotes, _save_px("twse")),
    ("px:tpex", tpex.daily_quotes, _save_px("tpex")),
    ("inst:twse", twse.institutional, _save_inst),
    ("inst:tpex", tpex.institutional, _save_inst),
    ("it:twse", twse.institutional_totals, _save_totals),
    ("mg:twse", twse.margin, _cols(MARGIN)),
    ("mg:tpex", tpex.margin, _cols(MARGIN)),
    ("qf:twse", twse.qfii, _cols(QFII)),
    ("qf:tpex", tpex.qfii, _cols(QFII)),
    ("sbl:twse", twse.sbl, _cols(SBL)),
    ("sbl:tpex", tpex.sbl, _cols(SBL)),
    ("dt:twse", _dt("twse"), _cols(["dt_volume"])),
    ("dt:tpex", _dt("tpex"), _cols(["dt_volume"])),
    ("val:twse", twse.valuation, _cols(VAL)),
    ("val:tpex", tpex.valuation, _cols(VAL)),
]


# ---------------- 交易日 / 指數 ----------------

def refresh_months(n_months):
    cur = (today().year, today().month)
    for (y, m) in months_back(n_months):
        key = f"mon:{y}{m:02d}"
        if (y, m) != cur and db.fetched_at(key):
            continue
        try:
            days = twse.trading_days(y, m)
            for r in days:
                db.conn().execute("INSERT INTO market_daily (date, volume, amount, trades) VALUES (?,?,?,?) "
                                  "ON CONFLICT(date) DO UPDATE SET volume=excluded.volume, amount=excluded.amount, trades=excluded.trades",
                                  (r["date"], r["volume"], r["amount"], r["trades"]))
            db.conn().commit()
            cols = ["idx", "date", "open", "high", "low", "close"]
            db.upsert("index_daily", [dict(r, idx="TAIEX") for r in twse.index_month(y, m)], cols)
            db.upsert("index_daily", [dict(r, idx="TPEX") for r in tpex.index_month(y, m)], cols)
            if days:
                db.mark(key, _ts())
        except Exception as e:  # noqa: BLE001
            _err(f"月資料 {y}-{m:02d}：{e}")


def trading_dates(n):
    rows = db.q("SELECT date FROM market_daily WHERE volume IS NOT NULL ORDER BY date DESC LIMIT ?", (n,))
    return [r["date"] for r in reversed(rows)]


# 融資融券、借券賣出晚間會分次更新（約 20:30 初版、22:30 完整版）：
# 若當天 22:30 以前抓過，之後的執行會再抓一次，以完整版為準
LATE_KINDS = {"mg:twse", "mg:tpex", "sbl:twse", "sbl:tpex"}
LATE_FINAL = "22:30"


def _need_refetch(kind, d, at):
    if kind not in LATE_KINDS:
        return False
    t = datetime.fromisoformat(at)
    return t.date().isoformat() == str(d) and t.strftime("%H:%M") < LATE_FINAL


def update_date(d):
    for kind, fetch, save in JOBS:
        key = f"{kind}:{d}"
        at = db.fetched_at(key)
        if at and not _need_refetch(kind, d, at):
            continue
        try:
            rows = fetch(d)
            if rows:
                save(rows, d)
                db.mark(key, _ts())
        except Exception as e:  # noqa: BLE001
            _err(f"{key}：{e}")


def update_days(days):
    refresh_months(days // 19 + 2)
    dates = trading_dates(days)
    t = str(today())
    if today().weekday() < 5 and t not in dates and now().hour >= 14:
        dates.append(t)
    dates = list(reversed(dates))  # 新到舊
    for i, d in enumerate(dates, 1):
        if out_of_time():
            log.warning("時間快到了，先抓到 %s 為止（還剩 %d 天沒抓），下次執行會接著補", dates[i - 2] if i > 1 else '-', len(dates) - i + 1)
            break
        log.info("[%d/%d] %s", i, len(dates), d)
        update_date(d)
        db.conn().commit()


# ---------------- 產業別 / 月營收 ----------------

def update_industries(force=False):
    at = db.fetched_at("isin")
    if at and not force and datetime.fromisoformat(at) > now() - timedelta(days=7):
        return
    try:
        for market in ("twse", "tpex"):
            data = isin.industries(market)
            db.conn().executemany(
                "INSERT INTO stocks (code, name, market, industry) VALUES (?,?,?,?) "
                "ON CONFLICT(code) DO UPDATE SET industry=excluded.industry",
                [(c, v["name"], market, v["industry"]) for c, v in data.items()])
            db.conn().commit()
        db.mark("isin", _ts())
    except Exception as e:  # noqa: BLE001
        _err(f"產業別：{e}")


def update_tags(force=False):
    """科技細分族群（產業價值鏈資訊平台），每週更新一次。"""
    at = db.fetched_at("ictags")
    if at and not force and datetime.fromisoformat(at) > now() - timedelta(days=7):
        return
    try:
        tags = ictpex.all_tags()
        if tags:
            db.conn().execute("DELETE FROM tags")
            db.conn().executemany("INSERT OR IGNORE INTO tags (code, tag) VALUES (?, ?)",
                                  [(c, t) for c, ts in tags.items() for t in sorted(ts)])
            db.conn().commit()
            db.mark("ictags", _ts())
    except Exception as e:  # noqa: BLE001
        _err(f"族群標籤：{e}")


def update_revenue(months=REVENUE_MONTHS):
    """月營收：最近兩個月每次重抓（公司陸續申報），更早的月份抓過就跳過。"""
    t = today()
    span = months_back(months + 1, t)[:-1]  # 不含當月（尚未公布）
    for i, (y, m) in enumerate(reversed(span)):
        for market in ("twse", "tpex"):
            key = f"rev:{market}:{y}{m:02d}"
            if i >= 2 and db.fetched_at(key):
                continue
            try:
                rows = mops.monthly_revenue(market, y, m)
                if rows:
                    db.upsert("revenue", rows, ["code", "ym", "revenue", "mom", "yoy", "cum_revenue", "cum_yoy", "note"])
                    db.mark(key, _ts())
            except Exception as e:  # noqa: BLE001
                _err(f"{key}：{e}")


# ---------------- 集保 ----------------

HOLD_COLS = ["code", "date", "level", "holders", "shares", "pct"]


def tdcc_latest():
    try:
        rows = [r for r in tdcc.latest_all() if is_listed_code(r["code"])]
        if rows and not db.fetched_at(f"tdcc:{rows[0]['date']}"):
            db.upsert("holding", rows, HOLD_COLS)
            db.mark(f"tdcc:{rows[0]['date']}", _ts())
            log.info("集保 %s：%d 列", rows[0]["date"], len(rows))
    except Exception as e:  # noqa: BLE001
        _err(f"集保開放資料：{e}")


def tdcc_backfill(seconds=TDCC_BACKFILL_SECONDS, weeks=TDCC_WEEKS):
    """逐步補齊個股集保歷史：依成交值由大到小，每次執行最多花 seconds 秒。"""
    if seconds <= 0:
        return
    try:
        avail = tdcc.available_dates()[:weeks]
    except Exception as e:  # noqa: BLE001
        _err(f"集保可查詢日期：{e}")
        return
    latest = db.one("SELECT MAX(date) d FROM daily")["d"]
    codes = [r["code"] for r in db.q(
        "SELECT d.code FROM daily d JOIN stocks s USING(code) WHERE d.date=? ORDER BY d.amount DESC", (latest,))]
    start, done = time.time(), 0
    for code in codes:
        have = {r["date"].replace("-", "") for r in db.q("SELECT DISTINCT date FROM holding WHERE code=?", (code,))}
        for d in avail:
            if d in have or db.fetched_at(f"hd:{code}:{d}"):
                continue
            if time.time() - start > seconds:
                log.info("集保歷史本次補了 %d 週，其餘下次繼續", done)
                return
            try:
                db.upsert("holding", tdcc.stock_week(code, d), HOLD_COLS)
                db.mark(f"hd:{code}:{d}", _ts())
                done += 1
            except Exception as e:  # noqa: BLE001
                _err(f"集保 {code} {d}：{e}")
                return
    log.info("集保歷史已全部補齊（本次 %d 週）", done)


# ---------------- 行事曆 ----------------

EV_COLS = ["date", "kind", "code", "title", "detail"]


def _try(name, fn):
    try:
        return fn()
    except Exception as e:  # noqa: BLE001
        _err(f"{name}：{e}")
        return None


def update_events():
    t = today()
    # 休市日（今年、明年）
    for y in (t.year, t.year + 1):
        rows = _try(f"休市日 {y}", lambda y=y: events.holidays(y))
        if rows:
            db.upsert("holidays", rows, ["date", "name"])
    # 美國經濟數據（本週，每次執行累積）
    rows = _try("美國經濟數據", events.us_calendar)
    if rows:
        db.conn().execute("DELETE FROM events WHERE kind='us' AND date>=?", (str(t - timedelta(days=1)),))
        db.upsert("events", [{"date": events.parse_us_time(r["at"]), "kind": "us", "code": "",
                              "title": r["title"], "detail": f"預測 {r['forecast'] or '-'}／前值 {r['previous'] or '-'}"} for r in rows], EV_COLS)
    rows = _try("FOMC", events.fomc)
    if rows:
        db.upsert("events", [dict(r, kind="fomc", code="") for r in rows], EV_COLS)
    # 個股：除權息、法說會、股東會
    for name, fn in [("上市除權息", events.twse_exdiv), ("上櫃除權息", events.tpex_exdiv)]:
        rows = _try(name, fn)
        if rows:
            db.upsert("events", rows, EV_COLS)
    nxt = (t.replace(day=1) + timedelta(days=32)).replace(day=1)
    for market in ("twse", "tpex"):
        for d in (t, nxt):
            rows = _try(f"法說會 {market} {d:%Y-%m}", lambda m=market, d=d: events.conferences(m, d.year, d.month))
            if rows:
                db.upsert("events", rows, EV_COLS)
        for y in [t.year] + ([t.year + 1] if t.month >= 10 else []):
            key = f"agm:{market}:{y}"
            at = db.fetched_at(key)
            if at and datetime.fromisoformat(at) > now() - timedelta(days=3):
                continue
            rows = _try(f"股東會 {market} {y}", lambda m=market, y=y: events.meetings(m, y))
            if rows is not None:
                db.upsert("events", rows, EV_COLS)
                db.mark(key, _ts())
    # 籌資類重大訊息（CB、海外存託憑證、公司債、現金增資）：近 30 天每天一頁，過去兩天以前抓過就不重抓
    for i in range(30, -1, -1):
        d = t - timedelta(days=i)
        key = f"ann:{d}"
        if i >= 2 and db.fetched_at(key):
            continue
        rows = _try(f"重大訊息 {d}", lambda d=d: events.announcements(d))
        if rows is not None:
            db.upsert("events", rows, EV_COLS)
            db.mark(key, _ts())
    # 一般事件只留 60 天；個股事件留 3 年，個股 K 線上要標出歷史重大訊息
    db.conn().execute("DELETE FROM events WHERE code='' AND date < ?", (str(t - timedelta(days=60)),))
    db.conn().execute("DELETE FROM events WHERE code<>'' AND date < ?", (str(t - timedelta(days=1100)),))
    db.conn().commit()


# ---------------- 除權息（股利） ----------------

DIV_COLS = ["code", "date", "cash", "stock", "src"]


def _save_div(rows, keep_final=True):
    """寫入股利；預告資料不覆蓋已確定的結果。"""
    if keep_final:
        final = {(r["code"], r["date"]) for r in db.q("SELECT code, date FROM dividends WHERE src IN ('twse', 'tpex')")}
        rows = [r for r in rows if (r["code"], r["date"]) not in final]
    db.upsert("dividends", rows, DIV_COLS)


def update_dividends():
    t = today()
    # 1. 結果表：過去年份各抓一次，今年每次抓近 45 天（第一次抓全年）
    for y in range(DIV_FROM_YEAR, t.year + 1):
        for market in ("twse", "tpex"):
            key = f"div:{market}:{y}"
            if y < t.year and db.fetched_at(key):
                continue
            start = datetime(y, 1, 1).date()
            if y == t.year and db.fetched_at(key):
                start = max(start, t - timedelta(days=45))
            end = min(datetime(y, 12, 31).date(), t)
            if market == "twse":
                res = _try(f"上市除權息結果 {y}", lambda s=start, e=end: dividends.twse_results(s, e))
                if res is None:
                    continue
                done, pending = res
                db.upsert("dividends", done, DIV_COLS)
                # 「權／權息」先記下來，之後再查明細；預告表已有確定數字的就不必查
                have = {(r["code"], r["date"]) for r in db.q("SELECT code, date FROM dividends")}
                db.upsert("dividends", [dict(p, cash=None, stock=None, src="twse-pending") for p in pending
                                        if (p["code"], p["date"]) not in have], DIV_COLS)
            else:
                rows = _try(f"上櫃除權息結果 {y}", lambda s=start, e=end: dividends.tpex_results(s, e))
                if rows is None:
                    continue
                db.upsert("dividends", rows, DIV_COLS)
            db.mark(key, _ts())
    # 2. 預告表（未來的除權息，也補上「權息」的確定數字）
    for name, fn in [("上市除權息預告", dividends.twse_preview), ("上櫃除權息預告", dividends.tpex_preview)]:
        rows = _try(name, fn)
        if rows:
            _save_div(rows)
            # 已過除權息日的預告數字可直接當結果
            db.conn().executemany("UPDATE dividends SET cash=?, stock=?, src=? WHERE code=? AND date=? AND src='twse-pending'",
                                  [(r["cash"], r["stock"], "twse", r["code"], r["date"]) for r in rows])
    # 3. 「權／權息」明細，新的先查，每次有上限，慢慢補齊
    pend = db.q("SELECT code, date FROM dividends WHERE src='twse-pending' ORDER BY date DESC LIMIT ?", (DIV_DETAIL_PER_RUN,))
    for r in pend:
        res = _try(f"除權息明細 {r['code']} {r['date']}", lambda r=r: dividends.twse_detail(r["code"], r["date"]))
        if res is None:
            continue
        cash, stock = res
        db.conn().execute("UPDATE dividends SET cash=?, stock=?, src='twse' WHERE code=? AND date=?", (cash, stock, r["code"], r["date"]))
    # 預告日已過很久仍沒有結果的（例如延後除息），移除預告
    db.conn().execute("DELETE FROM dividends WHERE src LIKE '%-pre' AND date < ?", (str(t - timedelta(days=20)),))
    db.conn().commit()


# ---------------- 財報（每季綜合損益表，累計數） ----------------

FIN_COLS = ["code", "y", "q", "rev", "gp", "op", "ni", "eps"]


def fin_deadline(y, q):
    """法定公告期限：Q1 5/15、Q2 8/14、Q3 11/14、年報隔年 3/31。"""
    from datetime import date
    return {1: date(y, 5, 15), 2: date(y, 8, 14), 3: date(y, 11, 14), 4: date(y + 1, 3, 31)}[q]


def update_financials():
    from datetime import date
    t = today()
    for y in range(FIN_FROM_YEAR, t.year + 1):
        for q in (1, 2, 3, 4):
            end = date(y, q * 3, 30 if q in (2, 3) else 31)
            if end >= t:
                continue  # 這季還沒結束
            final_after = fin_deadline(y, q) + timedelta(days=10)
            for market in ("twse", "tpex"):
                key = f"fin:{market}:{y}Q{q}"
                last = db.fetched_at(key)
                if last and last[:10] >= str(final_after):
                    continue  # 公告期限過後抓過，已完整
                if last and last[:10] == str(t):
                    continue  # 公告期間每天抓一次，陸續補上新公布的公司
                if last and t < fin_deadline(y, q) - timedelta(days=45):
                    continue  # 離公告期限還早，通常沒有公司公布
                rows = _try(f"財報 {market} {y}Q{q}", lambda m=market, y=y, q=q: financials.season(m, y, q))
                if rows is None:
                    continue
                db.upsert("fin", [{"code": c, "y": y, "q": q, **v} for c, v in rows.items()], FIN_COLS)
                db.mark(key, _ts())
    db.conn().commit()


# ---------------- 清理 ----------------

def prune():
    dates = trading_dates(KEEP_DAYS)
    if len(dates) >= KEEP_DAYS:
        cut = dates[0]
        db.conn().execute("DELETE FROM daily WHERE date < ?", (cut,))
        db.conn().execute("DELETE FROM holding WHERE date < ?", (cut,))
        db.conn().execute("DELETE FROM fetched WHERE key LIKE 'hd:%' AND substr(key, -8) < ?", (cut.replace("-", ""),))
        db.conn().commit()


def run(days=5, tdcc_seconds=TDCC_BACKFILL_SECONDS, max_minutes=None, quick=False):
    global _DEADLINE
    _DEADLINE = time.time() + max_minutes * 60 if max_minutes else None
    errors.clear()
    db.init()
    update_industries()
    update_tags()
    update_days(days)
    if quick:
        # 快速模式（盤後第一段）：只抓每日行情類資料，盡快部署；其餘留給之後的排程
        log.info("快速模式：略過月營收、重大訊息、除權息、財報、集保")
        return errors
    # 之後各段都先檢查時間；時間不夠就跳過，下次執行再補
    for name, fn in [("月營收", update_revenue), ("重大訊息", update_events), ("除權息", update_dividends),
                     ("財報", update_financials), ("集保最新一週", tdcc_latest)]:
        if out_of_time():
            log.warning("時間快到了，略過「%s」，下次執行再補", name)
            continue
        fn()
        db.conn().commit()
    left = time_left()
    if left is None or left > 60:
        tdcc_backfill(int(min(tdcc_seconds, left - 60)) if left is not None else tdcc_seconds)
    prune()
    return errors
