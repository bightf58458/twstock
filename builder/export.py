"""把 SQLite 匯出成網站用的靜態 JSON（site/data/）。"""
import json
import logging
import shutil
from pathlib import Path

from . import db
from .config import EXPORT_DAYS
from .scrapers.tdcc import LEVELS
from .update import trading_dates
from .utils import now

log = logging.getLogger("twstock.export")

STOCK_COLS = ["d", "o", "h", "l", "c", "chg", "v", "amt", "fi", "it", "dl", "tot",
              "mb", "ms", "mbal", "sb", "ss", "sbal", "off", "qp", "sblb", "dtv", "pe", "pb", "dy", "mlim"]


def _lots(x):
    return None if x is None else round(x / 1000)


def _r(x, n=2):
    return None if x is None else round(x, n)


def _dump(path: Path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def _row(r):
    return [
        r["date"], r["open"], r["high"], r["low"], r["close"], _r(r["change"]), _lots(r["volume"]),
        None if r["amount"] is None else int(r["amount"]),
        _lots(r["foreign_net"]), _lots(r["trust_net"]), _lots(r["dealer_net"]), _lots(r["total_net"]),
        r["margin_buy"], r["margin_sell"], r["margin_bal"], r["short_buy"], r["short_sell"], r["short_bal"], r["offset"],
        _r(r["qfii_pct"]), _lots(r["sbl_bal"]), _lots(r["dt_volume"]), _r(r["pe"]), _r(r["pb"]), _r(r["dy"]),
        r["margin_limit"],
    ]


# ---------------- 選股 ----------------

def _ma(vals, n):
    v = [x for x in vals[-n:] if x is not None]
    return sum(v) / n if len(v) == n else None


def _streak(vals):
    n, sign = 0, 0
    for v in reversed(vals):
        s = (v > 0) - (v < 0) if v is not None else 0
        if s == 0 or (sign and s != sign):
            break
        sign = s
        n += 1
    return n * sign


def _kd(h, l, c, n=9):
    k = d = 50.0
    ks, ds = [], []
    for i in range(len(c)):
        hh = max(h[max(0, i - n + 1): i + 1])
        ll = min(l[max(0, i - n + 1): i + 1])
        rsv = 50 if hh == ll else (c[i] - ll) / (hh - ll) * 100
        k = k * 2 / 3 + rsv / 3
        d = d * 2 / 3 + k / 3
        ks.append(k)
        ds.append(d)
    return ks, ds


STRATEGIES = [
    ("foreign_streak", "外資連買", "外資連續買超 3 日以上", ["連買天數", "5日買超(張)"]),
    ("trust_streak", "投信連買", "投信連續買超 3 日以上", ["連買天數", "5日買超(張)"]),
    ("inst_sync", "土洋同買", "外資與投信同日買超", ["外資(張)", "投信(張)"]),
    ("big_holder_up", "大戶增持", "千張大戶持股比例週增 0.3 個百分點以上", ["週增(百分點)", "千張大戶%"]),
    ("qfii_up", "外資持股增", "外資持股比例 5 日增加 0.3 個百分點以上", ["5日增(百分點)", "外資持股%"]),
    ("ma_bull", "均線多頭", "收盤 > MA5 > MA10 > MA20 > MA60", ["MA20乖離%", "成交量(張)"]),
    ("kd_golden", "KD 黃金交叉", "日 K 值向上穿越 D 值，且 K < 50", ["K", "D"]),
    ("breakout", "創 20 日新高", "收盤創 20 日新高且成交量大於 5 日均量 1.5 倍", ["量比", "成交量(張)"]),
    ("above_ma60", "站上季線", "今日收盤由下往上突破 60 日均線", ["季線", "成交量(張)"]),
    ("chip_stable", "籌碼安定", "5 日融資減少、股價上漲", ["融資5日增減(張)", "5日漲幅%"]),
    ("value", "低本益比高殖利率", "本益比 < 12 且殖利率 > 5%", ["本益比", "殖利率%"]),
    ("sunrise_d", "日級別日出", "收盤站上前一日高點，且當日收紅", ["前一日高點", "超越%"]),
    ("sunrise_w", "週級別日出", "本週收盤站上前一週高點，且週 K 收紅", ["前一週高點", "超越%"]),
    ("sunrise_m", "月級別日出", "本月收盤站上前一個月高點，且月 K 收紅", ["前一月高點", "超越%"]),
    ("sunset_d", "日級別日落", "收盤跌破前一日低點，且當日收黑", ["前一日低點", "跌破%"]),
    ("sunset_w", "週級別日落", "本週收盤跌破前一週低點，且週 K 收黑", ["前一週低點", "跌破%"]),
    ("sunset_m", "月級別日落", "本月收盤跌破前一個月低點，且月 K 收黑", ["前一月低點", "跌破%"]),
    ("needle", "爆量金針探底", "前一日位於低檔（收盤在月線下且觸及 20 日新低），留長下影線（下影線 ≥ 實體 2 倍且占全日振幅一半以上），成交量 ≥ 5 日均量 2 倍；今日收盤上漲", ["量比", "今日漲跌%"]),
    ("funding", "發債籌資題材", "近 30 日公告發行可轉債（CB）、海外籌資（ECB／GDR）或公司債（不含現金增資）", ["最近公告", "類型"]),
    ("ma20_up", "月線上揚且站上", "20 日均線向上，且收盤在 20 日均線之上", ["MA20", "乖離%"]),
    ("macd_zero", "MACD 零軸上金叉", "DIF 向上穿越 MACD 訊號線，且兩者皆在 0 軸之上", ["DIF", "MACD"]),
]


def _ema(vals, n):
    k, out, prev = 2 / (n + 1), [], None
    for v in vals:
        prev = v if prev is None else v * k + prev * (1 - k)
        out.append(prev)
    return out


def _periods(rows, period):
    """把日資料分成週/月區間：回傳 [(high, low, close, open), ...]，最後一筆為目前區間。"""
    from datetime import date as _d
    out, key = [], None
    for r in rows:
        y, m, d = map(int, r[0].split("-"))
        k = _d(y, m, d).isocalendar()[:2] if period == "W" else (y, m)
        if k != key:
            out.append([r[2], r[3], r[4], r[1]])
            key = k
        else:
            out[-1][0] = max(out[-1][0], r[2])
            out[-1][1] = min(out[-1][1], r[3])
            out[-1][2] = r[4]
    return out


def needle(rows):
    """爆量金針探底：前一日低檔長下影爆量，今日上漲。回傳 [量比, 今日漲跌%] 或 None。"""
    if len(rows) < 27:
        return None
    sig, today = rows[-2], rows[-1]
    o, h, l, c, v = sig[1], sig[2], sig[3], sig[4], sig[6]
    if None in (o, h, l, c, v) or h <= l:
        return None
    body = abs(c - o)
    lower = min(o, c) - l
    closes = [r[4] for r in rows[-22:-2]]
    vols = [r[6] or 0 for r in rows[-7:-2]]
    ma20 = sum(closes) / len(closes)
    low20 = min(r[3] for r in rows[-21:-1])
    avgv = sum(vols) / len(vols) if vols else 0
    if (lower >= 2 * max(body, (h - l) * 0.05) and lower >= (h - l) * 0.5 and c < ma20 and l <= low20
            and avgv and v >= 2 * avgv and today[4] > c):
        return [round(v / avgv, 2), round((today[4] / c - 1) * 100, 2)]
    return None


def _screen(code, name, rows, hold):
    """rows：該股票由舊到新的 _row() 列表。回傳 {策略: (排序值, [欄位值...])}。"""
    out = {}
    if len(rows) < 2 or rows[-1][4] is None:
        return out
    C = lambda i: [r[i] for r in rows]  # noqa: E731
    c, h, l, v = C(4), C(2), C(3), C(6)
    last = rows[-1]
    avg_v5 = _ma(v[:-1], 5)
    if (avg_v5 or 0) < 300:  # 排除冷門股（5 日均量 < 300 張）
        return out
    fi, it = C(8), C(9)
    sf, st = _streak(fi), _streak(it)
    if sf >= 3:
        out["foreign_streak"] = (sf * 1e9 + sum(x or 0 for x in fi[-5:]), [sf, sum(x or 0 for x in fi[-5:])])
    if st >= 3:
        out["trust_streak"] = (st * 1e9 + sum(x or 0 for x in it[-5:]), [st, sum(x or 0 for x in it[-5:])])
    if (fi[-1] or 0) > 0 and (it[-1] or 0) > 0:
        out["inst_sync"] = ((fi[-1] + it[-1]) * last[4], [fi[-1], it[-1]])
    if len(hold) >= 2:
        dlt = hold[-1][3] - hold[-2][3]
        if dlt >= 0.3:
            out["big_holder_up"] = (dlt, [round(dlt, 2), hold[-1][3]])
    qp = [x for x in C(19)[-6:] if x is not None]
    if len(qp) >= 2 and qp[-1] - qp[0] >= 0.3:
        out["qfii_up"] = (qp[-1] - qp[0], [round(qp[-1] - qp[0], 2), qp[-1]])
    m5, m10, m20, m60 = _ma(c, 5), _ma(c, 10), _ma(c, 20), _ma(c, 60)
    if m60 and c[-1] > m5 > m10 > m20 > m60:
        out["ma_bull"] = (v[-1] or 0, [round((c[-1] - m20) / m20 * 100, 2), v[-1]])
    if len(c) > 10:
        K, D = _kd(h, l, c)
        if K[-2] <= D[-2] and K[-1] > D[-1] and K[-1] < 50:
            out["kd_golden"] = (v[-1] or 0, [round(K[-1], 1), round(D[-1], 1)])
    if len(c) >= 21 and c[-1] >= max(h[-21:-1]) and avg_v5 and (v[-1] or 0) > avg_v5 * 1.5:
        out["breakout"] = ((v[-1] or 0) / avg_v5, [round((v[-1] or 0) / avg_v5, 2), v[-1]])
    if len(c) >= 61:
        p60 = _ma(c[:-1], 60)
        if m60 and p60 and c[-2] <= p60 and c[-1] > m60:
            out["above_ma60"] = (v[-1] or 0, [round(m60, 2), v[-1]])
    mb = [x for x in C(14)[-6:] if x is not None]
    if len(mb) == 6 and len(c) >= 6 and mb[-1] < mb[0] and c[-1] > c[-6]:
        pct = (c[-1] - c[-6]) / c[-6] * 100
        out["chip_stable"] = (pct, [mb[-1] - mb[0], round(pct, 2)])
    pe, dy = last[22], last[24]
    if pe and 0 < pe < 12 and dy and dy > 5:
        out["value"] = (dy, [pe, dy])
    # 日出：收盤站上前一個週期的高點，且當期收紅（收盤 > 開盤）
    if h[-2] is not None and c[-1] > h[-2] and last[1] is not None and c[-1] > last[1]:
        out["sunrise_d"] = ((c[-1] / h[-2] - 1) * 100, [h[-2], round((c[-1] / h[-2] - 1) * 100, 2)])
    for per, key in (("W", "sunrise_w"), ("M", "sunrise_m")):
        ps = _periods(rows, per)
        if len(ps) >= 2 and ps[-1][2] > ps[-2][0] and ps[-1][3] is not None and ps[-1][2] > ps[-1][3]:
            out[key] = ((ps[-1][2] / ps[-2][0] - 1) * 100, [ps[-2][0], round((ps[-1][2] / ps[-2][0] - 1) * 100, 2)])
    # 日落：收盤跌破前一個週期的低點，且當期收黑
    if l[-2] is not None and c[-1] < l[-2] and last[1] is not None and c[-1] < last[1]:
        out["sunset_d"] = ((1 - c[-1] / l[-2]) * 100, [l[-2], round((c[-1] / l[-2] - 1) * 100, 2)])
    for per, key in (("W", "sunset_w"), ("M", "sunset_m")):
        ps = _periods(rows, per)
        if len(ps) >= 2 and ps[-1][2] < ps[-2][1] and ps[-1][3] is not None and ps[-1][2] < ps[-1][3]:
            out[key] = ((1 - ps[-1][2] / ps[-2][1]) * 100, [ps[-2][1], round((ps[-1][2] / ps[-2][1] - 1) * 100, 2)])
    nd = needle(rows)
    if nd:
        out["needle"] = (nd[0], nd)
    if len(c) >= 21:
        m20p = _ma(c[:-1], 20)
        if m20 and m20p and m20 > m20p and c[-1] > m20:
            out["ma20_up"] = (v[-1] or 0, [round(m20, 2), round((c[-1] - m20) / m20 * 100, 2)])
    if len(c) >= 35:
        e12, e26 = _ema(c, 12), _ema(c, 26)
        dif = [a - b for a, b in zip(e12, e26)]
        dea = _ema(dif, 9)
        if dif[-2] <= dea[-2] and dif[-1] > dea[-1] and dif[-1] > 0 and dea[-1] > 0:
            out["macd_zero"] = (v[-1] or 0, [round(dif[-1], 2), round(dea[-1], 2)])
    return out


# ---------------- 匯出 ----------------

def export(out_dir: Path):
    db.init()
    data = out_dir / "data"
    if (data / "stock").exists():
        shutil.rmtree(data / "stock")
    dates = trading_dates(EXPORT_DAYS)
    if not dates:
        log.warning("資料庫沒有資料，略過匯出")
        return
    cut = dates[0]
    latest = db.one("SELECT MAX(date) d FROM daily WHERE close IS NOT NULL")["d"]
    stocks = {r["code"]: r for r in db.q("SELECT * FROM stocks")}
    tagmap = {}
    for r in db.q("SELECT code, tag FROM tags ORDER BY code, tag"):
        tagmap.setdefault(r["code"], []).append(r["tag"])

    # 集保摘要
    hold_all = {}
    for r in db.q("SELECT code, date, level, holders, pct FROM holding WHERE level IN (1,2,3,4,5,6,7,8,12,13,14,15,17) ORDER BY code, date"):
        w = hold_all.setdefault(r["code"], {}).setdefault(r["date"], {})
        w[r["level"]] = r
    hold_summary = {}
    for code, weeks in hold_all.items():
        arr = []
        for d in sorted(weeks):
            lv = weeks[d]
            g = lambda i, k: (lv.get(i) or {}).get(k) or 0  # noqa: E731
            holders = g(17, "holders") or None
            arr.append([d, holders, round(sum(g(i, "pct") for i in (12, 13, 14, 15)), 2), round(g(15, "pct"), 2),
                        round(sum(g(i, "pct") for i in range(1, 9)), 2)])
        hold_summary[code] = arr

    # 月營收
    revenue = {}
    for r in db.q("SELECT * FROM revenue ORDER BY code, ym"):
        revenue.setdefault(r["code"], []).append([r["ym"], r["revenue"], r["mom"], r["yoy"], r["cum_yoy"], r["note"]])

    # 除權息：每檔股票 [[除權息日, 每股現金股利, 每千股無償配股], ...]（資產頁自動登記股利、ETF 含息報酬）
    divs = {}
    for r in db.q("SELECT code, date, cash, stock FROM dividends WHERE cash IS NOT NULL AND (cash > 0 OR stock > 0) ORDER BY code, date"):
        divs.setdefault(r["code"], []).append([r["date"], round(r["cash"], 8), round(r["stock"] or 0, 4)])

    # 財報：累計數換算成單季（Q2＝上半年－Q1…），每檔保留近 24 季
    fins = {}
    cum = {}
    for r in db.q("SELECT * FROM fin ORDER BY code, y, q"):
        cum.setdefault(r["code"], {})[(r["y"], r["q"])] = r
    for code, m in cum.items():
        rows = []
        for (y, q), r in sorted(m.items()):
            p = m.get((y, q - 1)) if q > 1 else None
            if q > 1 and p is None:
                continue
            one = lambda k: (r[k] - p[k] if p[k] is not None else None) if p and r[k] is not None else (r[k] if q == 1 else None)  # noqa: E731
            rows.append([f"{y}Q{q}"] + [None if one(k) is None else round(one(k), 2) for k in ("rev", "gp", "op", "ni", "eps")])
        fins[code] = rows[-24:]

    stock_evs = {}  # 個股歷史重大訊息（K 線標記用）：code -> [[date, kind, title, detail], ...]
    for r in db.q("SELECT date, kind, code, title, detail FROM events WHERE code<>'' AND date<=? ORDER BY date", (now().date().isoformat(),)):
        stock_evs.setdefault(r["code"], []).append([r["date"], r["kind"], r["title"], r["detail"] or ""])
    quotes, screen = {}, {k[0]: [] for k in STRATEGIES}
    perf = {}  # code -> {n: (return%, amount)}
    cur, buf = None, []

    def flush(code, rows):
        if not rows or code not in stocks:
            return
        s = stocks[code]
        last = rows[-1]
        issued = db.one("SELECT issued_shares FROM daily WHERE code=? AND issued_shares IS NOT NULL ORDER BY date DESC LIMIT 1", (code,))
        weeks = hold_summary.get(code, [])
        lv_rows = {}
        for d in [w[0] for w in weeks[-2:]]:
            lv_rows[d] = [[x["level"], x["holders"], x["shares"], x["pct"]] for x in
                          db.q("SELECT level, holders, shares, pct FROM holding WHERE code=? AND date=? AND level<=15 ORDER BY level", (code, d))]
        _dump(data / "stock" / f"{code}.json", {
            "info": {"code": code, "name": s["name"], "market": s["market"], "industry": s["industry"] or "", "tags": tagmap.get(code, []),
                     "issued_shares": (issued or {}).get("issued_shares")},
            "cols": STOCK_COLS, "rows": rows,
            "holding": {"cols": ["d", "holders", "big400", "big1000", "small50"], "weeks": weeks, "levels": lv_rows,
                        "labels": {k: v for k, v in LEVELS.items() if k <= 15}},
            "revenue": {"cols": ["ym", "rev", "mom", "yoy", "cum_yoy", "note"], "rows": revenue.get(code, [])[-25:]},
            "div": divs.get(code, []),
            "ev": stock_evs.get(code, []),
            "fin": {"cols": ["yq", "rev", "gp", "op", "ni", "eps"], "unit": "千元", "rows": fins.get(code, [])},
        })
        if last[0] == latest and last[4] is not None:
            prev = last[4] - (last[5] or 0)
            pct = round((last[5] or 0) / prev * 100, 2) if prev else 0
            # 族群：產業價值鏈平台沒有收錄的股票，以交易所產業別當作族群
            groups = tagmap.get(code) or ([s["industry"]] if s["industry"] and s["industry"] != "ETF" else [])
            quotes[code] = [s["name"], s["market"], s["industry"] or "", last[4], last[5], pct, last[6], last[7], groups]
            perf[code] = {n: ((last[4] / rows[-1 - n][4] - 1) * 100, sum(r[7] or 0 for r in rows[-n:]))
                          for n in (5, 20) if len(rows) > n and rows[-1 - n][4]}
            # 當日：與「族群表現」相同，用交易所公布的漲跌（除權息日以參考價計算），每檔都納入
            perf[code][1] = (pct, last[7] or 0)
            for k, (score, vals) in _screen(code, s["name"], rows, weeks).items():
                screen[k].append((score, [code, s["name"], last[4], pct] + vals))

    cur_rows = db.conn().execute(f"SELECT code, date, {', '.join(db.DAILY_COLS)} FROM daily WHERE date>=? ORDER BY code, date", (cut,))
    n = 0
    for r in cur_rows:
        if r["code"] != cur:
            flush(cur, buf)
            n += 1
            cur, buf = r["code"], []
        if r["close"] is not None:
            buf.append(_row(r))
    flush(cur, buf)
    log.info("匯出 %d 檔股票", len(quotes))

    _dump(data / "quotes.json", {"date": latest, "cols": ["name", "market", "industry", "close", "chg", "pct", "vol", "amt", "tags"], "data": quotes})
    # 發債籌資題材：近 30 日有「發行」類的 CB／海外籌資／公司債公告
    from datetime import timedelta as _td2
    since = (now().date() - _td2(days=30)).isoformat()
    fund = {}
    for r in db.q("SELECT date, code, kind, title FROM events WHERE kind IN ('cb','gdr','bond') AND title LIKE '發行%' AND date>=? ORDER BY date", (since,)):
        fund[r["code"]] = r
    for code, r in fund.items():
        if code in quotes:
            q = quotes[code]
            screen["funding"].append((int(r["date"].replace("-", "")), [code, q[0], q[3], q[5], r["date"], r["title"].replace("發行", "")]))
    _dump(data / "screener.json", {"date": latest, "strategies": [
        {"id": k, "name": nm, "desc": desc, "cols": ["代號", "名稱", "收盤", "漲跌%"] + cols,
         "rows": [x[1] for x in sorted(screen[k], key=lambda t: -t[0])[:100]]} for k, nm, desc, cols in STRATEGIES]})
    for idx in ("TAIEX", "TPEX"):
        amt = {r["date"]: r["amount"] for r in db.q("SELECT date, amount FROM market_daily")} if idx == "TAIEX" else {}
        mk = "twse" if idx == "TAIEX" else "tpex"
        # 大盤融資餘額（張）與外資、投信買賣超（億元）：由個股資料加總，上市法人改用官方金額
        agg = {r["date"]: r for r in db.q(
            "SELECT d.date, SUM(d.margin_bal) mbal, SUM(d.foreign_net*d.close)/1e8 fi, SUM(d.trust_net*d.close)/1e8 it "
            "FROM daily d JOIN stocks s USING(code) WHERE s.market=? AND d.date>=? GROUP BY d.date", (mk, cut))}
        official = {}  # 上市：證交所公布的三大法人買賣金額
        if idx == "TAIEX":
            for r in db.q("SELECT date, name, net FROM inst_totals WHERE date>=?", (cut,)):
                o = official.setdefault(r["date"], {})
                if r["name"].startswith("外資"):
                    o["fi"] = o.get("fi", 0) + (r["net"] or 0) / 1e8
                elif r["name"] == "投信":
                    o["it"] = (r["net"] or 0) / 1e8
        rnd = lambda x: None if x is None else round(x, 2)  # noqa: E731
        rows = []
        for r in db.q("SELECT * FROM index_daily WHERE idx=? AND date>=? ORDER BY date", (idx, cut)):
            a, o = agg.get(r["date"], {}), official.get(r["date"], {})
            rows.append([r["date"], r["open"], r["high"], r["low"], r["close"], amt.get(r["date"]),
                         None if a.get("mbal") is None else int(a["mbal"]),
                         rnd(o.get("fi", a.get("fi"))), rnd(o.get("it", a.get("it")))])
        _dump(data / "index" / f"{idx}.json", {"cols": ["d", "o", "h", "l", "c", "amt", "mbal", "fi", "it"], "rows": rows})
    ind_of = lambda c: [quotes[c][2] or "其他"]  # noqa: E731
    tag_of = lambda c: quotes[c][8]  # noqa: E731
    summary = market_summary(latest, quotes)
    bh = big_holder_ranks(hold_summary, quotes)
    summary["big_week"] = bh.pop("big_week")
    summary["ranks"].update(bh)
    # 每個排行榜都附上集保：總股東人數、週增減、50 張以下散戶持股%、週增減（百分點）
    for k, rows in summary["ranks"].items():
        summary["ranks"][k] = [list(r[:5]) + holder_cols(hold_summary.get(r[0])) for r in rows]
    _dump(data / "market.json", {**summary, "limits": limits(quotes),
                                 "sector_perf": {"ind": sector_perf(quotes, perf, ind_of), "tag": sector_perf(quotes, perf, tag_of)},
                                 "tag_sectors": mark_main(group_today(quotes, tag_of), quotes)})
    _dump(data / "events.json", export_events(set(quotes)))
    _dump(data / "meta.json", {"updated": now().isoformat(timespec="minutes"), "latest": latest, "stocks": len(quotes)})


def market_summary(latest, quotes):
    base = ("SELECT d.code, s.name, s.market, s.industry, d.close, d.change, d.volume, d.amount, d.foreign_net, d.trust_net, "
            "d.dt_volume, ROUND(d.change*100.0/(d.close-d.change),2) pct FROM daily d JOIN stocks s USING(code) "
            "WHERE d.date=? AND d.close IS NOT NULL ")
    liquid = "AND d.volume>=500000 AND d.close-d.change>0 "

    def lst(sql, args=(latest,), val=None):
        return [[r["code"], r["name"], r["close"], r["pct"], val(r) if val else None] for r in db.q(sql, args)]

    ranks = {
        "gainers": lst(base + liquid + "ORDER BY pct DESC LIMIT 30", val=lambda r: _lots(r["volume"])),
        "losers": lst(base + liquid + "ORDER BY pct ASC LIMIT 30", val=lambda r: _lots(r["volume"])),
        "volume": lst(base + "ORDER BY d.volume DESC LIMIT 30", val=lambda r: _lots(r["volume"])),
        "amount": lst(base + "ORDER BY d.amount DESC LIMIT 30", val=lambda r: round(r["amount"] / 1e8, 2)),
        "foreign_buy": lst(base + "ORDER BY d.foreign_net*d.close DESC LIMIT 30", val=lambda r: _lots(r["foreign_net"])),
        "foreign_sell": lst(base + "ORDER BY d.foreign_net*d.close ASC LIMIT 30", val=lambda r: _lots(r["foreign_net"])),
        "trust_buy": lst(base + "ORDER BY d.trust_net*d.close DESC LIMIT 30", val=lambda r: _lots(r["trust_net"])),
        "trust_sell": lst(base + "ORDER BY d.trust_net*d.close ASC LIMIT 30", val=lambda r: _lots(r["trust_net"])),
        "daytrade": lst(base + "AND d.volume>=1000000 AND d.dt_volume IS NOT NULL ORDER BY d.dt_volume*1.0/d.volume DESC LIMIT 30",
                        val=lambda r: round(r["dt_volume"] / r["volume"] * 100, 1)),
    }
    prev5 = trading_dates(6)
    if len(prev5) == 6:
        ranks["qfii_up"] = [[r["code"], r["name"], r["close"], r["pct"], r["dq"]] for r in db.q(
            "SELECT a.code, s.name, a.close, ROUND(a.change*100.0/(a.close-a.change),2) pct, ROUND(a.qfii_pct-b.qfii_pct,2) dq "
            "FROM daily a JOIN daily b ON b.code=a.code AND b.date=? JOIN stocks s ON s.code=a.code "
            "WHERE a.date=? AND a.qfii_pct IS NOT NULL AND b.qfii_pct IS NOT NULL AND a.volume>=500000 "
            "ORDER BY dq DESC LIMIT 30", (prev5[0], latest))]
    breadth = db.q("SELECT s.market, SUM(d.change>0) up, SUM(d.change<0) down, SUM(d.change=0) flat FROM daily d "
                   "JOIN stocks s USING(code) WHERE d.date=? AND d.close IS NOT NULL GROUP BY s.market", (latest,))
    # 類股：成交值加權平均漲跌幅
    sec = {}
    for code, q in quotes.items():
        ind = q[2] or "其他"
        if code.startswith("00"):
            continue
        s = sec.setdefault(ind, {"name": ind, "n": 0, "up": 0, "down": 0, "amt": 0, "w": 0.0})
        s["n"] += 1
        s["up"] += q[4] > 0 if q[4] is not None else 0
        s["down"] += q[4] < 0 if q[4] is not None else 0
        a = q[7] or 0
        s["amt"] += a
        s["w"] += a * (q[5] or 0)
    sectors = sorted(({"name": s["name"], "n": s["n"], "up": s["up"], "down": s["down"], "amt": round(s["amt"] / 1e8, 1),
                       "pct": round(s["w"] / s["amt"], 2) if s["amt"] else 0} for s in sec.values() if s["n"] >= 3),
                     key=lambda x: -x["pct"])
    tdate = (db.one("SELECT MAX(date) d FROM inst_totals") or {}).get("d")
    idx = {}
    for name in ("TAIEX", "TPEX"):
        rows = db.q("SELECT date, open, high, low, close FROM index_daily WHERE idx=? ORDER BY date DESC LIMIT 2", (name,))
        if rows:
            c, p = rows[0]["close"], (rows[1]["close"] if len(rows) > 1 else None)
            idx[name] = {**rows[0], "change": round(c - p, 2) if p else None, "change_pct": round((c - p) / p * 100, 2) if p else None}
    mkt = db.one("SELECT * FROM market_daily WHERE volume IS NOT NULL ORDER BY date DESC LIMIT 1") or {}
    dt = db.one("SELECT dt_ratio_twse, dt_ratio_tpex FROM market_daily WHERE dt_ratio_twse IS NOT NULL ORDER BY date DESC LIMIT 1") or {}
    return {
        "date": latest, "indices": idx, "market": {**mkt, **dt}, "breadth": breadth, "sectors": sectors, "ranks": ranks,
        "inst_totals": db.q("SELECT name, buy, sell, net FROM inst_totals WHERE date=?", (tdate,)) if tdate else [],
        "inst_date": tdate,
    }


# ---------------- 漲跌停 ----------------

def _tick(p, etf):
    if etf:
        return 0.01 if p < 50 else 0.05
    return 0.01 if p < 10 else 0.05 if p < 50 else 0.1 if p < 100 else 0.5 if p < 500 else 1 if p < 1000 else 5


def limit_prices(prev, etf=False):
    """漲停價（前收×1.1 依升降單位捨去）與跌停價（前收×0.9 依升降單位進位）。"""
    import math
    up_raw, dn_raw = prev * 1.1, prev * 0.9
    tu, td = _tick(up_raw, etf), _tick(dn_raw, etf)
    return round(math.floor(up_raw / tu + 1e-9) * tu, 2), round(math.ceil(dn_raw / td - 1e-9) * td, 2)


def limits(quotes):
    up, dn = [], []
    for code, q in quotes.items():
        close, chg = q[3], q[4]
        if close is None or chg is None or chg == 0:
            continue
        prev = close - chg
        if prev <= 0:
            continue
        lu, ld = limit_prices(prev, code.startswith("00"))
        item = [code, q[0], "、".join(q[8][:3]) if len(q) > 8 and q[8] else (q[2] or "其他"), close, q[5], q[8] if len(q) > 8 and q[8] else [q[2] or "其他"]]
        if chg > 0 and close >= lu - 1e-6:
            up.append(item)
        elif chg < 0 and close <= ld + 1e-6:
            dn.append(item)

    def by_ind(lst):
        cnt = {}
        for x in lst:
            for g in x[5]:
                cnt[g] = cnt.get(g, 0) + 1
        return sorted(cnt.items(), key=lambda t: -t[1])
    out = {"up_by_ind": by_ind(up), "down_by_ind": by_ind(dn)}
    out["up"] = [x[:5] for x in up]
    out["down"] = [x[:5] for x in dn]
    return out


# ---------------- 產業漲幅 ----------------

def sector_perf(quotes, perf, groups_of):
    """各族群近 1/5/20 日成交值加權漲跌幅。groups_of(code) 回傳該股所屬族群清單（可多個）。"""
    out = {}
    for n in (1, 5, 20):
        agg = {}
        for code, p in perf.items():
            if n not in p or code.startswith("00"):
                continue
            ret, amt = p[n]
            for ind in groups_of(code):
                a = agg.setdefault(ind, {"w": 0.0, "amt": 0, "n": 0, "top": []})
                a["w"] += ret * amt
                a["amt"] += amt
                a["n"] += 1
                a["top"].append((ret, code, quotes[code][0]))
        rows = []
        for ind, a in agg.items():
            if a["n"] < 3 or not a["amt"]:
                continue
            srt = sorted(a["top"], reverse=True)
            rows.append({"name": ind, "pct": round(a["w"] / a["amt"], 2), "n": a["n"],
                         "leaders": [[c, nm, round(r, 2)] for r, c, nm in srt[:3]],
                         "laggards": [[c, nm, round(r, 2)] for r, c, nm in srt[::-1][:3]]})
        out[{1: "d", 5: "w", 20: "m"}[n]] = sorted(rows, key=lambda x: -x["pct"])
    return out


# ---------------- 行事曆 ----------------

def settlement_dates(months=4):
    """台指期月結算日：每月第三個星期三，遇休市順延至下一個交易日。"""
    from datetime import date as _d, timedelta as _td
    hol = {r["date"] for r in db.q("SELECT date FROM holidays")}
    t = now().date()
    out = []
    y, m = t.year, t.month
    for _ in range(months):
        d = _d(y, m, 1)
        d += _td(days=(2 - d.weekday()) % 7 + 14)
        while d.weekday() >= 5 or d.isoformat() in hol:
            d += _td(days=1)
        out.append(d.isoformat())
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return [d for d in out if d >= t.isoformat()][:3]


def general_events(days=100):
    """全市場例行日程：月營收公布期限（每月 10 日）、財報公布期限。"""
    from datetime import date as _d, timedelta as _td
    t = now().date()
    end = t + _td(days=days)
    out = []
    for y in (t.year, t.year + 1):
        for m in range(1, 13):
            d = _d(y, m, 10)
            if t - _td(days=3) <= d <= end:
                out.append([d.isoformat(), "rev", f"{m - 1 or 12} 月營收公布期限", "上市櫃公司須於每月 10 日前公告上月營收"])
        for (mm, dd, title) in [(3, 31, "年度財報公布期限"), (5, 15, "第一季財報公布期限"), (8, 14, "第二季財報公布期限"), (11, 14, "第三季財報公布期限")]:
            d = _d(y, mm, dd)
            if t - _td(days=3) <= d <= end:
                out.append([d.isoformat(), "fin", title, "一般上市櫃公司法定期限（金融業期限不同）"])
    return sorted(out)


def export_events(codes):
    from datetime import timedelta as _td
    t = now().date()
    lo, hi = (t - _td(days=30)).isoformat(), (t + _td(days=120)).isoformat()  # 籌資類公告保留近 30 天
    stocks = {}
    for r in db.q("SELECT date, kind, code, title, detail FROM events WHERE code<>'' AND date BETWEEN ? AND ? ORDER BY date", (lo, hi)):
        if r["code"] in codes:
            stocks.setdefault(r["code"], []).append([r["date"], r["kind"], r["title"], r["detail"] or ""])
    us = db.q("SELECT date, title, detail FROM events WHERE kind='us' AND date>=? ORDER BY date", ((t - _td(days=1)).isoformat(),))
    fomc = db.q("SELECT date, title, detail FROM events WHERE kind='fomc' AND date>=? ORDER BY date LIMIT 3", (t.isoformat(),))
    hol = db.q("SELECT date, name FROM holidays WHERE date BETWEEN ? AND ? ORDER BY date", (t.isoformat(), hi))
    return {"generated": now().isoformat(timespec="minutes"), "us": us, "fomc": fomc, "settlement": settlement_dates(),
            "holidays": hol, "general": general_events(), "stocks": stocks}



def mark_main(rows, quotes):
    """標出主族群（產業價值鏈的主標籤，或交易所產業別），其餘為細分族群。"""
    from .scrapers.ictpex import CHAINS
    main = set(CHAINS.values()) | {q[2] for q in quotes.values() if q[2]}
    for r in rows:
        r["main"] = r["name"] in main
    return rows


def group_today(quotes, groups_of):
    """當日各族群表現（同 market_summary 的 sectors 格式）。"""
    sec = {}
    for code, q in quotes.items():
        if code.startswith("00"):
            continue
        for g in groups_of(code):
            x = sec.setdefault(g, {"name": g, "n": 0, "up": 0, "down": 0, "amt": 0, "w": 0.0})
            x["n"] += 1
            x["up"] += (q[4] or 0) > 0
            x["down"] += (q[4] or 0) < 0
            x["amt"] += q[7] or 0
            x["w"] += (q[7] or 0) * (q[5] or 0)
    return sorted(({"name": x["name"], "n": x["n"], "up": x["up"], "down": x["down"], "amt": round(x["amt"] / 1e8, 1),
                    "pct": round(x["w"] / x["amt"], 2) if x["amt"] else 0} for x in sec.values() if x["n"] >= 3),
                  key=lambda x: -x["pct"])


def holder_cols(w):
    """最新一週的 [股東人數, 週增減, 50 張以下%, 週增減]；沒有資料為 None。"""
    if not w:
        return [None, None, None, None]
    a, b = w[-1], (w[-2] if len(w) > 1 else None)
    dh = a[1] - b[1] if b and a[1] is not None and b[1] is not None else None
    ds = round(a[4] - b[4], 2) if b and a[4] is not None and b[4] is not None else None
    return [a[1], dh, a[4], ds]


def big_holder_ranks(hold_summary, quotes, n=30):
    """上週千張大戶持股比例變化（百分點）：增加最多＝大戶買超、減少最多＝大戶賣超。"""
    rows = []
    for code, w in hold_summary.items():
        if code not in quotes or len(w) < 2 or code.startswith("00"):
            continue
        a, b = w[-1], w[-2]
        if a[3] is None or b[3] is None:
            continue
        q = quotes[code]
        rows.append([code, q[0], q[3], q[5], round(a[3] - b[3], 2)])
    rows.sort(key=lambda r: -r[4])
    return {"big_buy": rows[:n], "big_sell": [r for r in rows[::-1][:n]], "big_week": max((w[-1][0] for w in hold_summary.values() if w), default=None)}
