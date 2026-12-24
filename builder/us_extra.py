"""美股的籌碼、基本面、重大訊息（v1.3）。

資料來源（全部寫進使用者私人儲存庫，不放公開網站）：
- Massive（免費方案即包含）：SEC 申報索引、8-K 事件分類、Form 4 內部人交易、放空股數、每日放空量、IPO 清單
- 美國證管會 SEC EDGAR（政府公開資料）：XBRL 財報數字（companyfacts）、13F 機構持股季資料集、Form 144 內容

每一步都有時間上限、失敗不影響收盤資料；沒抓完的下次接著補。
"""
from __future__ import annotations

import csv
import io
import json
import logging
import os
import re
import time
import zipfile
from datetime import date, datetime, timedelta
from pathlib import Path

from . import us
from .us import conn, get, meta_get, meta_set, q, et_today, out_of_time, sec_get

log = logging.getLogger("twstock.us_extra")

FILING_FORMS = ["8-K", "10-Q", "10-K", "20-F", "40-F", "6-K", "S-1", "F-1", "S-3", "S-3ASR", "F-3", "S-8",
                "424B1", "424B3", "424B4", "424B5", "424B7", "144", "SC 13D", "SC 13G", "SC 13D/A", "SC 13G/A",
                "SCHEDULE 13D", "SCHEDULE 13G", "SCHEDULE 13D/A", "SCHEDULE 13G/A", "25-NSE"]
BACKFILL_DAYS = 400


def init_tables():
    conn().executescript("""
    CREATE TABLE IF NOT EXISTS filings (acc TEXT, code TEXT, form TEXT, date TEXT, url TEXT, cik TEXT, PRIMARY KEY (acc, code));
    CREATE INDEX IF NOT EXISTS fil_code ON filings(code, date);
    CREATE TABLE IF NOT EXISTS k8 (acc TEXT, code TEXT, date TEXT, cat TEXT, text TEXT, PRIMARY KEY (acc, code, cat));
    CREATE TABLE IF NOT EXISTS insider (id TEXT PRIMARY KEY, code TEXT, fdate TEXT, tdate TEXT, owner TEXT, title TEXT,
        tcode TEXT, shares REAL, price REAL, ad TEXT, after REAL);
    CREATE INDEX IF NOT EXISTS ins_code ON insider(code, tdate);
    CREATE TABLE IF NOT EXISTS f144 (acc TEXT PRIMARY KEY, code TEXT, date TEXT, person TEXT, shares REAL, value REAL, sale_date TEXT);
    CREATE TABLE IF NOT EXISTS si (code TEXT, date TEXT, shares REAL, dtc REAL, adv REAL, PRIMARY KEY (code, date));
    CREATE TABLE IF NOT EXISTS sv (code TEXT, date TEXT, ratio REAL, PRIMARY KEY (code, date));
    CREATE TABLE IF NOT EXISTS ipos (code TEXT PRIMARY KEY, listing TEXT, price REAL);
    CREATE TABLE IF NOT EXISTS fund (code TEXT PRIMARY KEY, cik TEXT, updated TEXT, js TEXT);
    CREATE TABLE IF NOT EXISTS inst (code TEXT, period TEXT, holders INTEGER, shares REAL, value REAL, PRIMARY KEY (code, period));
    CREATE TABLE IF NOT EXISTS cusip (cusip TEXT PRIMARY KEY, code TEXT);
    """)


def _since(key, days=BACKFILL_DAYS):
    return meta_get(key) or str(et_today() - timedelta(days=days))


def _paged(path, params, budget_end):
    """逐頁取回；時間不夠時停下。回傳 (結果, 是否完整)。"""
    out, url = [], path
    while url:
        js = get(url, params)
        if js is None:
            return out, False
        out += js.get("results") or []
        url, params = js.get("next_url"), None
        if url and (time.time() > budget_end or out_of_time()):
            return out, False
    return out, True


def _advance(key, rows, field, complete, overlap=5):
    """記錄下次從哪天開始抓：抓完就從今天往前幾天；沒抓完就從抓到的最後一天接著。"""
    if complete:
        meta_set(key, str(et_today() - timedelta(days=overlap)))
    elif rows:
        meta_set(key, max(r.get(field) or "" for r in rows) or _since(key))


def priority_codes():
    """使用者的美股自選與持股（從私人儲存庫的同步檔讀取），每天優先更新。"""
    p = Path(os.getenv("US_PRIORITY_FILE", "../cfg/twstock-settings.json"))
    try:
        data = json.loads(p.read_text()).get("data") or {}
    except Exception:  # noqa: BLE001
        return []
    codes = list(data.get("watch@us") or [])
    for t in (data.get("pfTx@us") or {}).values():
        if isinstance(t, dict) and t.get("code") and not t.get("del"):
            codes.append(t["code"])
    return list(dict.fromkeys(c.upper() for c in codes if isinstance(c, str)))


def _cik_map():
    """代號 → CIK（Massive 代號清單；缺的用 SEC 對照表補）。"""
    m = {r["code"]: (r["cik"] or "").zfill(10) for r in q("SELECT code, cik FROM tfigi") if r["cik"]}
    try:
        js = sec_get("https://www.sec.gov/files/company_tickers.json") or {}
        for v in js.values():
            m.setdefault(v["ticker"].upper().replace("-", "."), str(v["cik_str"]).zfill(10))
    except Exception as e:  # noqa: BLE001
        log.warning("SEC 代號對照表讀取失敗：%s", e)
    return m


# ---------------- 申報索引、8-K、Form 4、放空、IPO（Massive） ----------------
def update_filings(minutes=25):
    end = time.time() + minutes * 60
    since = _since("filings_since")
    res, done = _paged("/stocks/filings/vX/index", {"filing_date.gte": since, "form_type.any_of": ",".join(FILING_FORMS),
                                                     "limit": 10000, "sort": "filing_date.asc"}, end)
    rows = []
    for r in res:
        t = (r.get("ticker") or "").upper()
        if t and r.get("accession_number"):
            rows.append((r["accession_number"], t, r.get("form_type") or "", r.get("filing_date") or "", r.get("filing_url") or "", r.get("cik") or ""))
    conn().executemany("INSERT OR REPLACE INTO filings VALUES (?,?,?,?,?,?)", rows)
    _advance("filings_since", res, "filing_date", done)
    conn().commit()
    log.info("SEC 申報 %d 筆（自 %s）", len(rows), since)


def update_k8(minutes=15):
    end = time.time() + minutes * 60
    since = _since("k8_since", 120)
    res, done = _paged("/stocks/filings/8-K/vX/disclosures", {"filing_date.gte": since, "limit": 1000, "sort": "filing_date.asc"}, end)
    rows = []
    for r in res:
        cat = r.get("tertiary_category") or r.get("secondary_category") or r.get("primary_category") or ""
        for t in r.get("tickers") or []:
            rows.append((r.get("accession_number") or "", t.upper(), r.get("filing_date") or "", cat, (r.get("supporting_text") or "")[:400]))
    conn().executemany("INSERT OR REPLACE INTO k8 VALUES (?,?,?,?,?)", rows)
    _advance("k8_since", res, "filing_date", done)
    conn().commit()
    log.info("8-K 事件分類 %d 筆", len(rows))


def update_form4(minutes=25):
    end = time.time() + minutes * 60
    since = _since("form4_since")
    res, done = _paged("/stocks/filings/vX/form-4", {"filing_date.gte": since, "limit": 10000, "sort": "filing_date.asc"}, end)
    rows = []
    for r in res:
        ticks = r.get("tickers") or ([r["ticker"]] if r.get("ticker") else [])
        if isinstance(ticks, str):
            ticks = [ticks]
        title = r.get("officer_title") or ("董事" if r.get("is_director") else "") or ("10% 大股東" if r.get("is_ten_percent_owner") else "")
        for t in ticks:
            key = "|".join(str(r.get(k) or "") for k in ("accession_number", "owner_cik", "transaction_code", "transaction_date",
                                                        "transaction_shares", "transaction_price_per_share", "shares_owned_following_transaction"))
            rows.append((key + "|" + t, t.upper(), r.get("filing_date") or "", r.get("transaction_date") or r.get("filing_date") or "",
                         r.get("owner_name") or "", title, r.get("transaction_code") or "", r.get("transaction_shares") or 0,
                         r.get("transaction_price_per_share") or 0, r.get("transaction_acquired_disposed") or "",
                         r.get("shares_owned_following_transaction")))
    conn().executemany("INSERT OR REPLACE INTO insider VALUES (?,?,?,?,?,?,?,?,?,?,?)", rows)
    _advance("form4_since", res, "filing_date", done, overlap=3)
    conn().commit()
    log.info("內部人交易 %d 筆", len(rows))


def update_short(minutes=10):
    end = time.time() + minutes * 60
    since = _since("si_since")
    res, done = _paged("/stocks/v1/short-interest", {"settlement_date.gte": since, "limit": 50000, "sort": "settlement_date.asc"}, end)
    conn().executemany("INSERT OR REPLACE INTO si VALUES (?,?,?,?,?)",
                       [(r["ticker"], r["settlement_date"], r.get("short_interest"), r.get("days_to_cover"), r.get("avg_daily_volume"))
                        for r in res if r.get("ticker") and r.get("settlement_date")])
    _advance("si_since", res, "settlement_date", done, overlap=20)
    # 每日放空量：保留最近 60 個交易日
    days = [r["date"] for r in q("SELECT date FROM days WHERE n>0 ORDER BY date DESC LIMIT 60")]
    have = {r["date"] for r in q("SELECT DISTINCT date FROM sv")}
    for d in sorted(set(days) - have, reverse=True):
        if time.time() > end or out_of_time():
            break
        rs, _ = _paged("/stocks/v1/short-volume", {"date": d, "limit": 50000}, end)
        conn().executemany("INSERT OR REPLACE INTO sv VALUES (?,?,?)",
                           [(r["ticker"], d, r.get("short_volume_ratio")) for r in rs if r.get("ticker")])
        conn().commit()
    if days:
        conn().execute("DELETE FROM sv WHERE date < ?", (min(days),))
    conn().commit()
    log.info("放空資料：股數 %d 筆", len(res))


def update_ipos():
    if (meta_get("ipos_at") or "") >= str(et_today() - timedelta(days=6)):
        return
    res, _ = _paged("/vX/reference/ipos", {"listing_date.gte": str(et_today() - timedelta(days=400)), "limit": 1000, "order": "asc"}, time.time() + 300)
    conn().executemany("INSERT OR REPLACE INTO ipos VALUES (?,?,?)",
                       [(r["ticker"], r["listing_date"], r.get("final_issue_price")) for r in res
                        if r.get("ticker") and r.get("listing_date") and (r.get("ipo_status") or "history") in ("history", "listed", "")])
    meta_set("ipos_at", et_today())
    conn().commit()


# ---------------- Form 144 內容（SEC） ----------------
_F144 = {"shares": r"<noOfUnitsSold>([\d.,]+)<", "value": r"<aggregateMarketValue>([\d.,]+)<",
         "sale": r"<approxSaleDate>([^<]+)<", "person": r"<nameOfPersonForWhoseAccountTheSecuritiesAreToBeSold>([^<]+)<"}


def update_f144(codes, minutes=8):
    end = time.time() + minutes * 60
    lo = str(et_today() - timedelta(days=90))
    done = {r["acc"] for r in q("SELECT acc FROM f144")}
    todo = [r for r in q("SELECT acc, code, date, cik FROM filings WHERE form='144' AND date>=? ORDER BY date DESC", (lo,))
            if r["acc"] not in done and r["code"] in codes]
    n = 0
    for r in todo:
        if time.time() > end or out_of_time():
            break
        cik = str(int(r["cik"])) if (r["cik"] or "").isdigit() else ""
        if not cik:
            continue
        acc = r["acc"]
        try:
            txt = us.sec_text(f"https://www.sec.gov/Archives/edgar/data/{cik}/{acc.replace('-', '')}/{acc}.txt")
        except Exception:  # noqa: BLE001
            continue
        f = {k: (m.group(1).strip() if (m := re.search(p, txt or "")) else None) for k, p in _F144.items()}
        num = lambda v: float(v.replace(",", "")) if v else None  # noqa: E731
        sale = f["sale"]
        if sale and re.match(r"\d{2}/\d{2}/\d{4}", sale):
            sale = f"{sale[6:10]}-{sale[:2]}-{sale[3:5]}"
        conn().execute("INSERT OR REPLACE INTO f144 VALUES (?,?,?,?,?,?,?)",
                       (acc, r["code"], r["date"], f["person"] or "", num(f["shares"]), num(f["value"]), sale or ""))
        n += 1
    conn().commit()
    log.info("Form 144 內容 %d 筆", n)


# ---------------- 基本面：SEC XBRL companyfacts ----------------
CONCEPTS = {
    "rev": [("us-gaap", "Revenues"), ("us-gaap", "RevenueFromContractWithCustomerExcludingAssessedTax"),
            ("us-gaap", "RevenueFromContractWithCustomerIncludingAssessedTax"), ("us-gaap", "SalesRevenueNet"),
            ("us-gaap", "RevenuesNetOfInterestExpense"), ("ifrs-full", "Revenue")],
    "gp": [("us-gaap", "GrossProfit"), ("ifrs-full", "GrossProfit")],
    "op": [("us-gaap", "OperatingIncomeLoss"), ("ifrs-full", "ProfitLossFromOperatingActivities")],
    "ni": [("us-gaap", "NetIncomeLoss"), ("us-gaap", "ProfitLoss"), ("ifrs-full", "ProfitLossAttributableToOwnersOfParent"),
           ("ifrs-full", "ProfitLoss")],
    "eps": [("us-gaap", "EarningsPerShareDiluted"), ("us-gaap", "EarningsPerShareBasic"),
            ("ifrs-full", "DilutedEarningsLossPerShare"), ("ifrs-full", "BasicEarningsLossPerShare")],
    "ocf": [("us-gaap", "NetCashProvidedByUsedInOperatingActivities"), ("ifrs-full", "CashFlowsFromUsedInOperatingActivities")],
    "capex": [("us-gaap", "PaymentsToAcquirePropertyPlantAndEquipment"),
              ("ifrs-full", "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities")],
    "assets": [("us-gaap", "Assets"), ("ifrs-full", "Assets")],
    "liab": [("us-gaap", "Liabilities"), ("ifrs-full", "Liabilities")],
    "equity": [("us-gaap", "StockholdersEquity"), ("us-gaap", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"),
               ("ifrs-full", "EquityAttributableToOwnersOfParent"), ("ifrs-full", "Equity")],
    "cash": [("us-gaap", "CashAndCashEquivalentsAtCarryingValue"), ("ifrs-full", "CashAndCashEquivalents")],
}
INSTANT = {"assets", "liab", "equity", "cash"}
FUND_COLS = ["end", "rev", "gp", "op", "ni", "eps", "ocf", "capex", "assets", "liab", "equity", "cash"]
FORMS_OK = {"10-Q", "10-K", "10-Q/A", "10-K/A", "20-F", "20-F/A", "40-F", "40-F/A", "10-KT"}


def _days(a, b):
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def _facts(units, cur):
    """取某個單位的數字；同一期間有多筆時用最新申報的。"""
    best = {}
    for f in units.get(cur) or []:
        if f.get("form") not in FORMS_OK or f.get("val") is None:
            continue
        k = (f.get("start"), f["end"])
        if k not in best or (f.get("filed") or "") > (best[k].get("filed") or ""):
            best[k] = f
    return list(best.values())


def quarters_of(facts):
    """期間型數字 → {季末: 單季值, ...}, {年末: 全年值}。
    10-Q 的現金流量是年初累計數，用同一起始日的相鄰兩筆相減得到單季；第四季＝全年－前三季累計。"""
    qv, av, by_start = {}, {}, {}
    for f in facts:
        if not f.get("start"):
            continue
        d = _days(f["start"], f["end"])
        if 75 <= d <= 105:
            qv[f["end"]] = f["val"]
        elif 340 <= d <= 390:
            av[f["end"]] = f["val"]
        by_start.setdefault(f["start"], []).append(f)
    for fs in by_start.values():
        fs.sort(key=lambda f: f["end"])
        for a, b in zip(fs, fs[1:]):
            if 75 <= _days(a["end"], b["end"]) <= 105 and b["end"] not in qv:
                qv[b["end"]] = b["val"] - a["val"]
    # 只有單季（沒有累計數）時：第四季＝全年－同年度三個單季
    for f in facts:
        if f.get("start") and 340 <= _days(f["start"], f["end"]) <= 390 and f["end"] not in qv:
            inside = [v for e, v in qv.items() if f["start"] < e < f["end"] and _days(f["start"], e) <= 290]
            if len(inside) == 3:
                qv[f["end"]] = f["val"] - sum(inside)
    return qv, av


def parse_companyfacts(js):
    facts = js.get("facts") or {}
    # 幣別：營收或資產最常用的單位
    cur = "USD"
    for tax, name in CONCEPTS["rev"] + CONCEPTS["assets"]:
        u = (facts.get(tax, {}).get(name) or {}).get("units") or {}
        cands = [k for k in u if "/" not in k and k != "shares" and k != "pure"]
        if cands:
            cur = max(cands, key=lambda k: len(u[k]))
            break
    qd, ad = {}, {}
    for key, cands in CONCEPTS.items():
        qm, am = {}, {}
        unit = f"{cur}/shares" if key == "eps" else cur
        for tax, name in cands:
            units = (facts.get(tax, {}).get(name) or {}).get("units") or {}
            fs = _facts(units, unit)
            if not fs:
                continue
            if key in INSTANT:
                for f in fs:
                    qm.setdefault(f["end"], f["val"])
                    am.setdefault(f["end"], f["val"])
            else:
                a, b = quarters_of(fs)
                for k, v in a.items():
                    qm.setdefault(k, v)
                for k, v in b.items():
                    am.setdefault(k, v)
        qd[key], ad[key] = qm, am
    # 負債沒有直接申報時：負債＋權益總額－權益
    for d in (qd, ad):
        if not d["liab"]:
            le = {}
            for tax, name in [("us-gaap", "LiabilitiesAndStockholdersEquity")]:
                for f in _facts((facts.get(tax, {}).get(name) or {}).get("units") or {}, cur):
                    le.setdefault(f["end"], f["val"])
            d["liab"] = {k: v - d["equity"][k] for k, v in le.items() if k in d["equity"]}

    def table(d, n, flows):
        ends = sorted({e for k in flows for e in d[k]})[-n:]
        if not ends:
            return []
        # 資產負債表的日期可能和季末差幾天：取 10 天內最近的一筆
        def near(m, e):
            if e in m:
                return m[e]
            c = [k for k in m if abs(_days(k, e)) <= 10]
            return m[min(c, key=lambda k: abs(_days(k, e)))] if c else None
        return [[e] + [(near(d[k], e) if k in INSTANT else d[k].get(e)) for k in FUND_COLS[1:]] for e in ends]

    so = None
    for f in ((facts.get("dei", {}).get("EntityCommonStockSharesOutstanding") or {}).get("units") or {}).get("shares") or []:
        if so is None or f["end"] > so[1]:
            so = (f["val"], f["end"])
    rnd = lambda r: [r[0]] + [None if v is None else (round(v, 4) if i == 5 else round(v)) for i, v in enumerate(r[1:], 1)]  # noqa: E731
    return {"cur": cur, "cols": FUND_COLS, "q": [rnd(r) for r in table(qd, 12, ["rev", "ni", "eps"])],
            "a": [rnd(r) for r in table(ad, 6, ["rev", "ni", "eps"])], "so": so[0] if so else None, "so_date": so[1] if so else None}


def update_fund(prio, minutes=30):
    """財報數字：自選與持股優先；有新財報（10-Q/10-K/20-F）申報的重抓；其餘依成交值補齊，約 90 天更新一次。"""
    end = time.time() + minutes * 60
    ciks = _cik_map()
    have = {r["code"]: r["updated"] for r in q("SELECT code, updated FROM fund")}
    fresh = {r["code"] for r in q("""SELECT DISTINCT f.code FROM filings f JOIN fund d ON d.code=f.code
                                     WHERE f.form IN ('10-Q','10-K','20-F','40-F','10-Q/A','10-K/A') AND f.date > d.updated""")}
    latest = (q("SELECT MAX(date) d FROM days WHERE n>0") or [{}])[0].get("d")
    ranked = [r["code"] for r in q("""SELECT d.code FROM daily d JOIN tickers t ON t.code=d.code
                                      WHERE d.date=? AND t.type IN ('CS','ADRC','OS') ORDER BY d.c*d.v DESC""", (latest,))] if latest else []
    old = str(et_today() - timedelta(days=90))
    todo = [c for c in prio if c not in have or have[c] < str(et_today() - timedelta(days=7))] + sorted(fresh) + \
           [c for c in ranked if c not in have] + [c for c in ranked if c in have and have[c] < old]
    by_cik, n = {}, 0
    for code in dict.fromkeys(todo):
        if time.time() > end or out_of_time():
            break
        cik = ciks.get(code) or ciks.get(code.replace(".", "-"))
        if not cik:
            continue
        if cik not in by_cik:
            try:
                js = sec_get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json")
                by_cik[cik] = parse_companyfacts(js) if js else None
            except Exception as e:  # noqa: BLE001
                log.warning("財報 %s 讀取失敗：%s", code, e)
                by_cik[cik] = None
        if by_cik[cik] is not None:
            conn().execute("INSERT OR REPLACE INTO fund VALUES (?,?,?,?)", (code, cik, str(et_today()), json.dumps(by_cik[cik], separators=(",", ":"))))
            n += 1
            if n % 100 == 0:
                conn().commit()
    conn().commit()
    log.info("財報更新 %d 檔", n)


# ---------------- 13F 機構持股（SEC 季資料集） ----------------
F13_PAGE = "https://www.sec.gov/data-research/sec-markets-data/form-13f-data-sets"
_NAME_STRIP = re.compile(r"\b(INC|CORP|CORPORATION|CO|COMPANY|LTD|LIMITED|PLC|HOLDINGS?|GROUP|THE|CLASS [A-Z]|CL [A-Z]|N ?V|S ?A|AG|SE|LP|LLC|ADR|SPONSORED|ORD|COM|NEW)\b")


def _norm(s):
    s = re.sub(r"[^A-Z0-9 ]", " ", (s or "").upper())
    return " ".join(_NAME_STRIP.sub(" ", s).split())


def _period(s):  # 30-SEP-2026 → 2026-09-30
    try:
        return datetime.strptime(s.strip(), "%d-%b-%Y").date().isoformat()
    except Exception:  # noqa: BLE001
        return None


def update_13f(max_sets=2, minutes=25):
    end = time.time() + minutes * 60
    done = set(json.loads(meta_get("f13_done") or "[]"))
    try:
        html = us.sec_text(F13_PAGE)
    except Exception as e:  # noqa: BLE001
        log.warning("讀不到 13F 資料集清單：%s", e)
        return
    links = list(dict.fromkeys(re.findall(r'href="([^"]+_form13f\.zip)"', html or "")))
    links = [("https://www.sec.gov" + u if u.startswith("/") else u) for u in links]
    links.sort(key=lambda u: re.search(r"(\d{2}[a-z]{3}\d{4})-", u) and datetime.strptime(re.search(r"(\d{2}[a-z]{3}\d{4})-", u).group(1), "%d%b%Y") or datetime.min,
               reverse=True)
    todo = [u for u in links[:4] if u.rsplit("/", 1)[-1] not in done][:max_sets]
    if not todo:
        return
    figi = {}
    for r in q("SELECT code, cfigi, sfigi FROM tfigi"):
        for f in (r["cfigi"], r["sfigi"]):
            if f:
                figi[f] = r["code"]
    names = {}
    for r in q("SELECT code, name FROM tickers WHERE type IN ('CS','ADRC','OS')"):
        names.setdefault(_norm(r["name"]), []).append(r["code"])
    cmap = {r["cusip"]: r["code"] for r in q("SELECT cusip, code FROM cusip")}
    for url in todo:
        if time.time() > end or out_of_time():
            break
        name = url.rsplit("/", 1)[-1]
        log.info("13F 資料集 %s 下載中…", name)
        try:
            blob = us.sec_bytes(url)
        except Exception as e:  # noqa: BLE001
            log.warning("13F 下載失敗：%s", e)
            continue
        z = zipfile.ZipFile(io.BytesIO(blob))
        member = lambda n: next(m for m in z.namelist() if m.upper().endswith(n))  # noqa: E731
        sub = {}
        with z.open(member("SUBMISSION.TSV")) as f:
            for r in csv.DictReader(io.TextIOWrapper(f, "utf-8", errors="replace"), delimiter="\t"):
                if r.get("SUBMISSIONTYPE") == "13F-HR" and (p := _period(r.get("PERIODOFREPORT") or "")):
                    sub[r["ACCESSION_NUMBER"]] = (p, r.get("CIK"))
        agg, learn = {}, {}
        with z.open(member("INFOTABLE.TSV")) as f:
            for r in csv.DictReader(io.TextIOWrapper(f, "utf-8", errors="replace"), delimiter="\t"):
                s = sub.get(r.get("ACCESSION_NUMBER"))
                if not s or (r.get("PUTCALL") or "").strip() or (r.get("SSHPRNAMTTYPE") or "").strip() != "SH":
                    continue
                cu = (r.get("CUSIP") or "").strip().upper()
                if not cu:
                    continue
                fg = (r.get("FIGI") or "").strip()
                if fg in figi:
                    learn[cu] = figi[fg]
                elif cu not in learn and cu not in cmap and "COM" in (r.get("TITLEOFCLASS") or "").upper():
                    c = names.get(_norm(r.get("NAMEOFISSUER")))
                    if c and len(c) == 1:
                        learn.setdefault(cu, c[0])
                a = agg.setdefault((cu, s[0]), [set(), 0.0, 0.0])
                a[0].add(s[1])
                a[1] += float(r.get("SSHPRNAMT") or 0)
                a[2] += float(r.get("VALUE") or 0)
        cmap.update({k: v for k, v in learn.items() if k not in cmap})
        conn().executemany("INSERT OR IGNORE INTO cusip VALUES (?,?)", list(learn.items()))
        rows = {}
        for (cu, p), (h, sh, val) in agg.items():
            code = cmap.get(cu)
            if not code:
                continue
            x = rows.setdefault((code, p), [0, 0.0, 0.0])
            x[0] += len(h); x[1] += sh; x[2] += val  # noqa: E702
        conn().executemany("INSERT OR REPLACE INTO inst VALUES (?,?,?,?,?)", [(c, p, h, sh, v) for (c, p), (h, sh, v) in rows.items()])
        done.add(name)
        meta_set("f13_done", json.dumps(sorted(done)))
        conn().commit()
        log.info("13F %s：%d 檔股票", name, len({c for c, _ in rows}))


def run(minutes_left):
    """依序執行；每一步都有自己的時間上限，失敗只記警告。"""
    init_tables()
    prio = priority_codes()
    top = [r["code"] for r in q("""SELECT d.code FROM daily d WHERE d.date=(SELECT MAX(date) FROM days WHERE n>0)
                                   ORDER BY d.c*d.v DESC LIMIT 400""")]
    steps = [(update_filings, {}), (update_k8, {}), (update_form4, {}), (update_short, {}), (update_ipos, {}),
             (update_f144, {"codes": set(prio) | set(top)}), (update_fund, {"prio": prio}), (update_13f, {})]
    for fn, kw in steps:
        if out_of_time():
            log.info("時間到，%s 之後的步驟下次再補", fn.__name__)
            break
        try:
            fn(**kw)
        except Exception as e:  # noqa: BLE001
            log.warning("%s 失敗：%s", fn.__name__, e)


# ---------------- 匯出 ----------------
K8_ZH = [("result", "財報發布"), ("earning", "財報發布"), ("guidance", "財務預測"), ("officer", "主管異動"), ("director", "董事異動"),
         ("executive", "主管異動"), ("compensat", "薪酬"), ("acquisi", "併購"), ("merger", "合併"), ("dispos", "處分資產"),
         ("bankrupt", "破產"), ("delist", "下市"), ("offering", "發行證券"), ("equity_securit", "發行股票"), ("unregistered", "私募發行"),
         ("securities", "證券發行"), ("debt", "借款／發債"), ("credit", "借款／信用額度"), ("loan", "借款"), ("note", "發債"),
         ("dividend", "股利"), ("repurchase", "庫藏股"), ("buyback", "庫藏股"), ("split", "股票分割"), ("litigation", "訴訟"),
         ("legal", "法律事件"), ("impair", "資產減損"), ("auditor", "更換會計師"), ("accountant", "更換會計師"), ("restat", "財報重編"),
         ("vote", "股東會表決"), ("shareholder", "股東事項"), ("restructur", "重組"), ("layoff", "裁員"), ("cyber", "資安事件"),
         ("agreement", "重大合約"), ("contract", "重大合約"), ("partner", "合作"), ("regulation_fd", "公開說明（Reg FD）"),
         ("fd_disclosure", "公開說明（Reg FD）"), ("clinical", "臨床試驗"), ("fda", "FDA 審查"), ("product", "產品"), ("other", "其他事件")]
FORM_ZH = {"10-Q": ("fin", "季報（10-Q）"), "10-K": ("fin", "年報（10-K）"), "20-F": ("fin", "年報（20-F）"), "40-F": ("fin", "年報（40-F）"),
           "6-K": ("k8", "外國公司重大訊息（6-K）"), "8-K": ("k8", "重大事件（8-K）"), "S-1": ("offer", "申請發行新股（S-1）"),
           "F-1": ("offer", "申請發行新股（F-1）"), "S-3": ("offer", "增資發行登記（S-3）"), "S-3ASR": ("offer", "增資發行登記（S-3ASR）"),
           "F-3": ("offer", "增資發行登記（F-3）"), "S-8": ("offer", "員工認股登記（S-8）"), "424B1": ("offer", "發行定價（424B1）"),
           "424B4": ("offer", "發行定價（424B4）"), "424B5": ("offer", "增資發行說明書（424B5）"), "424B7": ("offer", "股東釋股說明書（424B7）"),
           "424B3": ("offer", "股份轉售／發行說明書（424B3）"), "144": ("f144", "內部人預計賣股（144）"),
           "SC 13D": ("holder", "持股 5% 以上（13D，主動型）"), "SCHEDULE 13D": ("holder", "持股 5% 以上（13D，主動型）"),
           "SC 13G": ("holder", "持股 5% 以上（13G，被動型）"), "SCHEDULE 13G": ("holder", "持股 5% 以上（13G，被動型）"),
           "SC 13D/A": ("holder", "大股東持股變動（13D/A）"), "SCHEDULE 13D/A": ("holder", "大股東持股變動（13D/A）"),
           "SC 13G/A": ("holder", "大股東持股變動（13G/A）"), "SCHEDULE 13G/A": ("holder", "大股東持股變動（13G/A）"),
           "25-NSE": ("k8", "下市（25-NSE）")}
TCODE = {"P": "公開市場買進", "S": "公開市場賣出", "A": "獲配股票", "M": "執行選擇權", "F": "繳稅扣股", "G": "贈與", "D": "賣回公司",
         "C": "轉換", "X": "執行權證", "J": "其他"}


def k8_zh(cat):
    c = (cat or "").lower()
    for k, v in K8_ZH:
        if k in c:
            return v
    return c.replace("_", " ").strip().capitalize() or "重大事件"


def prepare(latest, codes):
    """匯出前整理：每檔的事件（K 線標記用）、明細、選股訊號。回傳 dict。"""
    init_tables()
    lo2 = str(date.fromisoformat(latest) - timedelta(days=750))
    lo1 = str(date.fromisoformat(latest) - timedelta(days=BACKFILL_DAYS))
    k8 = {}
    for r in q("SELECT acc, code, cat FROM k8"):
        k8.setdefault((r["acc"], r["code"]), []).append(k8_zh(r["cat"]))
    f144 = {r["acc"]: r for r in q("SELECT * FROM f144")}
    per = {c: {"fil": [], "ins": [], "f144": [], "ev": []} for c in codes}
    for r in q("SELECT acc, code, form, date, url FROM filings WHERE date>=? ORDER BY date DESC", (lo1,)):
        x = per.get(r["code"])
        if x is None:
            continue
        kind, label = FORM_ZH.get(r["form"], ("k8", r["form"]))
        cats = list(dict.fromkeys(k8.get((r["acc"], r["code"]), [])))
        if r["form"] == "8-K" and cats:
            label = "、".join(cats[:3]) + "（8-K）"
            if any(c == "財報發布" for c in cats):
                kind = "fin"
        detail = ""
        if r["form"] == "144" and (f := f144.get(r["acc"])):
            parts = [f["person"], f"{f['shares']:,.0f} 股" if f["shares"] else "", f"約 ${f['value'] / 1e6:,.2f}M" if f["value"] else "",
                     f"預計 {f['sale_date']} 起賣" if f["sale_date"] else ""]
            detail = "・".join(p for p in parts if p)
            x["f144"].append([r["date"], f["person"], f["shares"], f["value"], f["sale_date"]])
        x["fil"].append([r["date"], r["form"], label, kind, r["url"], detail])
        if r["form"] not in ("6-K", "S-8", "424B3") and not r["form"].endswith("/A"):
            x["ev"].append([r["date"], kind, label, detail])
    # 內部人交易：明細保留一年；K 線標記只標公開市場買進，以及單日賣出 100 萬美元以上
    day = {}
    for r in q("SELECT * FROM insider WHERE tdate>=? ORDER BY tdate DESC", (lo1,)):
        x = per.get(r["code"])
        if x is None:
            continue
        x["ins"].append([r["tdate"], r["owner"], r["title"], r["tcode"], r["shares"], r["price"], r["ad"], r["after"], r["fdate"]])
        if r["tcode"] in ("P", "S"):
            d = day.setdefault((r["code"], r["tdate"], r["tcode"]), [0.0, 0.0, set()])
            d[0] += r["shares"] or 0
            d[1] += (r["shares"] or 0) * (r["price"] or 0)
            d[2].add(r["owner"])
    for (c, d, t), (sh, val, who) in day.items():
        if t == "P" or val >= 1e6:
            per[c]["ev"].append([d, "insb" if t == "P" else "inss", f"內部人{'買進' if t == 'P' else '賣出'} ${val / 1e6:,.2f}M",
                                 f"{len(who)} 人・{sh:,.0f} 股"])
    # 股票分割／合併
    for r in q("SELECT code, date, sfrom, sto FROM splits WHERE date>=?", (lo2,)):
        if r["code"] in per and r["sfrom"] and r["sto"]:
            f, t = r["sfrom"], r["sto"]
            per[r["code"]]["ev"].append([r["date"], "split", f"股票{'分割' if t > f else '合併'} {f:g}→{t:g}", f"{f:g} 股變 {t:g} 股"])
    # 預估解禁：上市日 + 180 天
    for r in q("SELECT code, listing FROM ipos"):
        if r["code"] in per and r["listing"]:
            un = str(date.fromisoformat(r["listing"]) + timedelta(days=180))
            per[r["code"]]["lockup"] = un
            per[r["code"]]["ev"].append([un, "lockup", "預估閉鎖期解禁", f"上市日 {r['listing']} + 180 天（實際以公開說明書為準）"])
    for c, x in per.items():
        x["ev"] = sorted((e for e in x["ev"] if e[0] >= lo2), key=lambda e: e[0])
    return per


def export(base, quotes, per, latest):
    """寫出 us/extra/CODE.json、events.json，並回傳選股策略。"""
    lo = str(date.fromisoformat(latest) - timedelta(days=30))
    si, sv, inst, fund = {}, {}, {}, {}
    for r in q("SELECT code, date, shares, dtc FROM si ORDER BY date"):
        si.setdefault(r["code"], []).append([r["date"], r["shares"], r["dtc"]])
    for r in q("SELECT code, date, ratio FROM sv ORDER BY date"):
        sv.setdefault(r["code"], []).append([r["date"], r["ratio"]])
    for r in q("SELECT code, period, holders, shares, value FROM inst ORDER BY period"):
        inst.setdefault(r["code"], []).append([r["period"], r["holders"], r["shares"], r["value"]])
    for r in q("SELECT code, js FROM fund"):
        fund[r["code"]] = json.loads(r["js"])
    out = base / "extra"
    out.mkdir(parents=True, exist_ok=True)
    events = {}
    sc = {k: [] for k in ("insider_buy", "insider_sell", "short_high", "inst_up", "offering", "lockup_soon", "rev_growth", "eps_turn")}
    for code, v in quotes.items():
        x = per.get(code) or {}
        f = fund.get(code)
        d = {"si": si.get(code, [])[-26:], "sv": sv.get(code, []), "ins": x.get("ins", [])[:300], "f144": x.get("f144", []),
             "inst": inst.get(code, [])[-8:], "fund": f, "fil": x.get("fil", [])[:200], "lockup": x.get("lockup")}
        if any(d[k] for k in ("si", "sv", "ins", "inst", "fund", "fil")):
            us._dump(out / f"{code.replace('/', '_')}.json", d)
        recent = [e for e in x.get("ev", []) if e[0] >= lo]
        if recent:
            events[code] = recent
        name, close, pct = v[0], v[3], v[5]
        head = [code, name, close, pct]
        # ---- 選股訊號 ----
        buys = [i for i in x.get("ins", []) if i[3] == "P" and i[0] >= lo]
        if buys:
            val = sum((i[4] or 0) * (i[5] or 0) for i in buys)
            sc["insider_buy"].append((val, head + [len({i[1] for i in buys}), round(val)]))
        sells = [i for i in x.get("ins", []) if i[3] == "S" and i[0] >= lo]
        sval = sum((i[4] or 0) * (i[5] or 0) for i in sells)
        if sval >= 5e6:
            sc["insider_sell"].append((sval, head + [len({i[1] for i in sells}), round(sval)]))
        so = (f or {}).get("so")
        if d["si"] and so:
            pctf = d["si"][-1][1] / so * 100 if d["si"][-1][1] else 0
            if pctf >= 15 or (d["si"][-1][2] or 0) >= 7:
                sc["short_high"].append((pctf, head + [round(pctf, 2), d["si"][-1][2]]))
        if len(d["inst"]) >= 2 and d["inst"][-2][2]:
            chg = (d["inst"][-1][2] - d["inst"][-2][2]) / d["inst"][-2][2] * 100
            if chg >= 10 and d["inst"][-1][1] >= 20:
                sc["inst_up"].append((chg, head + [round(chg, 1), d["inst"][-1][1]]))
        offs = [e for e in x.get("fil", []) if e[3] == "offer" and e[0] >= lo and e[1] not in ("S-8",)]
        if offs:
            sc["offering"].append((offs[0][0], head + [offs[0][0], offs[0][1]]))
        if x.get("lockup") and latest <= x["lockup"] <= str(date.fromisoformat(latest) + timedelta(days=30)):
            sc["lockup_soon"].append((-int(x["lockup"].replace("-", "")), head + [x["lockup"], (date.fromisoformat(x["lockup"]) - date.fromisoformat(latest)).days]))
        qrows = (f or {}).get("q") or []
        if len(qrows) >= 5 and qrows[-1][1] and qrows[-5][1] and qrows[-5][1] > 0:
            g = (qrows[-1][1] - qrows[-5][1]) / qrows[-5][1] * 100
            if g >= 20:
                sc["rev_growth"].append((g, head + [round(g, 1), qrows[-1][0]]))
        eps = [r for r in qrows if r[5] is not None]
        if len(eps) >= 2 and eps[-1] is qrows[-1] and eps[-1][5] > 0 >= eps[-2][5]:
            sc["eps_turn"].append((eps[-1][5], head + [eps[-2][5], eps[-1][5]]))
    us._dump(base / "events.json", {"generated": datetime.now().isoformat(timespec="minutes"), "general": [], "stocks": events})
    meta = {"insider_buy": ("內部人買進", "近 30 天有董事、主管或大股東在公開市場買進（Form 4）", ["買進人數", "買進金額(USD)"]),
            "insider_sell": ("內部人大額賣出", "近 30 天內部人在公開市場賣出合計 500 萬美元以上", ["賣出人數", "賣出金額(USD)"]),
            "short_high": ("放空比例高", "放空股數佔流通股 15% 以上，或回補天數 7 天以上", ["放空佔比%", "回補天數"]),
            "inst_up": ("機構持股增", "最新一季 13F 機構持股股數季增 10% 以上（至少 20 家機構）", ["季增%", "機構家數"]),
            "offering": ("近期增資發行", "近 30 天有發行新股相關申報（S-1／S-3／F-1／F-3／424B）", ["申報日", "申報類型"]),
            "lockup_soon": ("即將解禁", "上市滿 180 天的預估閉鎖期解禁日在 30 天內", ["預估解禁日", "剩餘天數"]),
            "rev_growth": ("營收年增 20%", "最新一季營收比去年同季成長 20% 以上", ["年增%", "季末"]),
            "eps_turn": ("EPS 轉正", "最新一季 EPS 由負（或零）轉正", ["上季 EPS", "本季 EPS"])}
    return [{"id": k, "name": meta[k][0], "desc": meta[k][1], "cols": ["代號", "名稱", "收盤", "漲跌%"] + meta[k][2],
             "rows": [r for _, r in sorted(v, key=lambda t: t[0], reverse=True)[:100]]} for k, v in sc.items()]
