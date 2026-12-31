"""美股資料端：用假的 Massive API 測試抓取、拆股調整與匯出。"""
import io
import json
import math
import zipfile
from datetime import date, timedelta

import pytest

from builder import us, us_extra


def f13_zip():
    """假的 13F 季資料集：兩家機構持有 NVDA（以 FIGI 對應）、一家持有 AAPL（以名稱對應）。"""
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("SUBMISSION.tsv", "ACCESSION_NUMBER\tFILING_DATE\tSUBMISSIONTYPE\tCIK\tPERIODOFREPORT\n"
                   "A1\t14-NOV-2026\t13F-HR\t111\t30-SEP-2026\nA2\t14-NOV-2026\t13F-HR\t222\t30-SEP-2026\n")
        z.writestr("INFOTABLE.tsv", "ACCESSION_NUMBER\tNAMEOFISSUER\tTITLEOFCLASS\tCUSIP\tFIGI\tVALUE\tSSHPRNAMT\tSSHPRNAMTTYPE\tPUTCALL\n"
                   "A1\tNVIDIA CORPORATION\tCOM\t67066G104\tBBG000BBJQV0\t1000\t100\tSH\t\n"
                   "A2\tNVIDIA CORP\tCOM\t67066G104\t\t2000\t200\tSH\t\n"
                   "A2\tNVIDIA CORP\tCALL\t67066G104\t\t9999\t999\tSH\tCALL\n"
                   "A2\tAPPLE INC\tCOM\t037833100\t\t500\t50\tSH\t\n")
    return b.getvalue()


def companyfacts():
    """假的 XBRL：Q1–Q3 單季營收、全年營收（第四季要用相減）、現金流量為年初累計。"""
    def dur(start, end, val, form="10-Q", filed="2026-01-01"):
        return {"start": start, "end": end, "val": val, "form": form, "filed": filed}
    rev = [dur("2025-01-01", "2025-03-31", 100), dur("2025-04-01", "2025-06-30", 110), dur("2025-07-01", "2025-09-30", 120),
           dur("2025-01-01", "2025-12-31", 460, "10-K", "2026-02-01"), dur("2026-01-01", "2026-03-31", 150)]
    ocf = [dur("2025-01-01", "2025-03-31", 10), dur("2025-01-01", "2025-06-30", 25), dur("2025-01-01", "2025-09-30", 45)]
    eps = [{**dur("2025-01-01", "2025-03-31", -0.1)}, {**dur("2026-01-01", "2026-03-31", 0.5)}]
    inst = lambda end, v: {"end": end, "val": v, "form": "10-Q", "filed": "2026-05-01"}  # noqa: E731
    return {"facts": {"us-gaap": {
        "Revenues": {"units": {"USD": rev}}, "NetCashProvidedByUsedInOperatingActivities": {"units": {"USD": ocf}},
        "EarningsPerShareDiluted": {"units": {"USD/shares": eps}}, "NetIncomeLoss": {"units": {"USD": [dur("2026-01-01", "2026-03-31", 20)]}},
        "Assets": {"units": {"USD": [inst("2026-03-31", 1000)]}}, "StockholdersEquity": {"units": {"USD": [inst("2026-03-31", 600)]}},
        "LiabilitiesAndStockholdersEquity": {"units": {"USD": [inst("2026-03-31", 1000)]}}},
        "dei": {"EntityCommonStockSharesOutstanding": {"units": {"shares": [{"end": "2026-04-20", "val": 1000000, "form": "10-Q"}]}}}}}


class Resp:
    def __init__(self, js, code=200, text=None, content=None):
        self._js, self.status_code = js, code
        self.text, self.content = text, content

    def json(self):
        return self._js

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(self.status_code)


def price(code, i):
    base = {"AAPL": 150, "SPY": 500, "QQQ": 400, "DIA": 380, "IWM": 200, "NVDA": 800, "SOXX": 220, "MSFT": 400, "AMD": 150}[code]
    return base * (1 + 0.1 * math.sin(i / 7)) + i * 0.2


@pytest.fixture
def fake(tmp_path, monkeypatch):
    monkeypatch.setattr(us, "DB_PATH", tmp_path / "us.db")
    monkeypatch.setattr(us, "MIN_GAP", 0)
    monkeypatch.setattr(us, "_conn", None)
    monkeypatch.setenv("MASSIVE_API_KEY", "test")
    today = date(2026, 12, 24)
    monkeypatch.setattr(us, "et_today", lambda: today)
    holiday = "2026-11-26"
    split_day = "2026-12-10"
    calls = []

    def get(url, params=None, timeout=None, headers=None):
        calls.append(url)
        if "sec.gov/files/company_tickers.json" in url:
            assert "User-Agent" in (headers or {})
            return Resp({"0": {"cik_str": 320193, "ticker": "AAPL"}, "1": {"cik_str": 1045810, "ticker": "NVDA"},
                         "2": {"cik_str": 789019, "ticker": "MSFT"}, "3": {"cik_str": 2488, "ticker": "AMD"}})
        if "data.sec.gov/submissions/" in url:
            sic = {"0000320193": 3571, "0001045810": 3674, "0000789019": 7372, "0000002488": 3674}[url.split("CIK")[1][:10]]
            return Resp({"sic": str(sic), "sicDescription": "X"})
        if "/v3/reference/dividends" in url:
            if params and "apiKey" in params and "cursor" not in url and not url.endswith("p2"):
                return Resp({"results": [{"id": "d1", "ticker": "AAPL", "ex_dividend_date": "2026-11-10", "pay_date": "2026-11-13",
                                          "cash_amount": 0.26, "dividend_type": "CD"}], "next_url": "https://api.massive.com/v3/reference/dividends/p2"})
            return Resp({"results": [{"id": "d2", "ticker": "SPY", "ex_dividend_date": "2026-12-19", "pay_date": "2026-12-31",
                                      "cash_amount": 1.8, "dividend_type": "CD"}]})
        if "data.sec.gov/api/xbrl/companyfacts/" in url:
            return Resp(companyfacts())
        if "form-13f-data-sets" in url and url.endswith(".zip"):
            return Resp(None, content=f13_zip())
        if "form-13f-data-sets" in url:
            return Resp(None, text='<a href="/files/structureddata/data/form-13f-data-sets/01sep2026-30nov2026_form13f.zip">Sep</a>')
        if "Archives/edgar/data/" in url:
            return Resp(None, text="<noOfUnitsSold>50,000</noOfUnitsSold><aggregateMarketValue>7500000</aggregateMarketValue>"
                                   "<approxSaleDate>12/20/2026</approxSaleDate><nameOfPersonForWhoseAccountTheSecuritiesAreToBeSold>Jane Doe"
                                   "</nameOfPersonForWhoseAccountTheSecuritiesAreToBeSold>")
        if "/stocks/filings/vX/index" in url:
            return Resp({"results": [
                {"accession_number": "0001-26-1", "ticker": "AMD", "form_type": "8-K", "filing_date": "2026-12-15", "filing_url": "https://sec/1", "cik": "2488"},
                {"accession_number": "0001-26-2", "ticker": "AMD", "form_type": "S-3", "filing_date": "2026-12-16", "filing_url": "https://sec/2", "cik": "2488"},
                {"accession_number": "0001-26-3", "ticker": "AMD", "form_type": "144", "filing_date": "2026-12-17", "filing_url": "https://sec/3", "cik": "2488"},
                {"accession_number": "0001-26-4", "ticker": "AMD", "form_type": "10-Q", "filing_date": "2026-11-01", "filing_url": "https://sec/4", "cik": "2488"}]})
        if "/stocks/filings/8-K/vX/disclosures" in url:
            return Resp({"results": [{"accession_number": "0001-26-1", "tickers": ["AMD"], "filing_date": "2026-12-15",
                                      "primary_category": "corporate", "secondary_category": "management", "tertiary_category": "officer_departure",
                                      "supporting_text": "CFO resigned"}]})
        if "/stocks/filings/vX/form-4" in url:
            mk = lambda o, c, sh, px, ad: {"accession_number": "x" + o + c, "tickers": ["AMD"], "filing_date": "2026-12-18",  # noqa: E731
                                          "transaction_date": "2026-12-16", "owner_name": o, "owner_cik": o, "officer_title": "CEO",
                                          "transaction_code": c, "transaction_shares": sh, "transaction_price_per_share": px,
                                          "transaction_acquired_disposed": ad, "shares_owned_following_transaction": 1000}
            return Resp({"results": [mk("Lisa", "P", 10000, 150, "A"), mk("Bob", "S", 50000, 150, "D")]})
        if "/stocks/v1/short-interest" in url:
            return Resp({"results": [{"ticker": "AMD", "settlement_date": "2026-11-28", "short_interest": 100000, "days_to_cover": 2.5, "avg_daily_volume": 40000},
                                     {"ticker": "AMD", "settlement_date": "2026-12-15", "short_interest": 200000, "days_to_cover": 8, "avg_daily_volume": 25000}]})
        if "/stocks/v1/short-volume" in url:
            return Resp({"results": [{"ticker": "AMD", "date": params["date"], "short_volume_ratio": 42.5}]})
        if "/vX/reference/ipos" in url:
            return Resp({"results": [{"ticker": "AMD", "listing_date": "2026-07-01", "final_issue_price": 20, "ipo_status": "history"}]})
        if "/v3/reference/tickers" in url:
            return Resp({"results": [{"ticker": t, "name": n, "type": ty, "primary_exchange": "XNAS", "cik": cik, "composite_figi": fg} for t, n, ty, cik, fg in [
                ("AAPL", "Apple Inc.", "CS", "0000320193", ""), ("NVDA", "NVIDIA Corp", "CS", "0001045810", "BBG000BBJQV0"),
                ("SPY", "SPDR S&P 500", "ETF", "", ""), ("QQQ", "Invesco QQQ", "ETF", "", ""), ("DIA", "SPDR Dow", "ETF", "", ""),
                ("IWM", "iShares Russell 2000", "ETF", "", ""), ("SOXX", "iShares Semiconductor", "ETF", "", ""),
                ("MSFT", "Microsoft", "CS", "0000789019", ""), ("AMD", "AMD", "CS", "0000002488", "")]]})
        if "/v3/reference/splits" in url:
            return Resp({"results": [{"id": "s1", "ticker": "NVDA", "execution_date": split_day, "split_from": 1, "split_to": 4}]})
        if "/grouped/" in url:
            d = url.rsplit("/", 1)[1]
            if d == holiday:
                return Resp({"resultsCount": 0})
            i = (date.fromisoformat(d) - date(2026, 1, 1)).days
            res = []
            for t in ("AAPL", "NVDA", "SPY", "QQQ", "DIA", "IWM", "SOXX", "MSFT", "AMD"):
                c = price(t, i)
                if t == "NVDA" and d >= split_day:
                    c /= 4
                res.append({"T": t, "o": c * 0.99, "h": c * 1.01, "l": c * 0.98, "c": c, "v": 5_000_000, "vw": c})
            return Resp({"resultsCount": len(res), "results": res})
        raise AssertionError(url)

    monkeypatch.setattr(us.requests, "get", get)
    monkeypatch.setattr(us, "SEC_GAP", 0)
    pf = tmp_path / "twstock-settings.json"
    pf.write_text(json.dumps({"data": {"watch@us": ["AMD"], "pfTx@us": {"a": {"code": "NVDA", "type": "buy"}}}}))
    monkeypatch.setenv("US_PRIORITY_FILE", str(pf))
    yield calls
    us.close()


def test_fetch_split_export(fake, tmp_path):
    # 先抓到拆股日前（模擬：拆股前就已經抓好的資料）
    us.update_tickers()
    for d in ["2026-12-07", "2026-12-08", "2026-12-09"]:
        us.fetch_day(d)
    us.conn().execute("UPDATE days SET fetched_on='2026-12-09'")
    us.run(days=40)
    rows = us.q("SELECT date, c FROM daily WHERE code='NVDA' ORDER BY date")
    assert len(rows) >= 40
    assert not us.q("SELECT 1 FROM daily WHERE date='2026-11-26'")  # 假日沒有資料
    # 拆股前抓的資料要被調整成拆股後的基準：前後收盤不會跳 4 倍
    before = [r["c"] for r in rows if r["date"] < "2026-12-10"][-1]
    after = [r["c"] for r in rows if r["date"] >= "2026-12-10"][0]
    assert 0.8 < after / before < 1.2
    us.run(days=40)  # 第二次執行不會重複調整
    rows2 = us.q("SELECT c FROM daily WHERE code='NVDA' AND date='2026-12-08'")
    assert abs(rows2[0]["c"] - [r["c"] for r in rows if r["date"] == "2026-12-08"][0]) < 1e-9

    out = tmp_path / "out"
    us.export(out)
    base = out / "us"
    meta = json.loads((base / "meta.json").read_text())
    assert meta["latest"] == "2026-12-23" and meta["stocks"] == 9
    qd = json.loads((base / "quotes.json").read_text())["data"]
    # 族群：SEC 產業代碼 3674 → 半導體、7372 → 軟體與網路；ETF 自成一組
    assert qd["AAPL"][0] == "Apple Inc." and qd["AAPL"][2] == "電腦與周邊" and qd["SPY"][2] == "ETF"
    assert qd["NVDA"][8] == ["半導體"] and qd["MSFT"][8] == ["軟體與網路"] and qd["SPY"][8] == ["ETF"]
    st = json.loads((base / "stock" / "AAPL.json").read_text())
    assert st["cols"][:5] == ["d", "o", "h", "l", "c"] and st["rows"][-1][0] == "2026-12-23"
    assert st["rows"][-1][6] == 5000  # 千股
    assert st["div"] == [["2026-11-10", 0.26, 0, "2026-11-13"]]  # 配息（跨頁）
    assert json.loads((base / "stock" / "SPY.json").read_text())["div"][0][1] == 1.8
    assert json.loads((base / "stock" / "NVDA.json").read_text())["splits"] == [["2026-12-10", 1, 4]]
    mk = json.loads((base / "market.json").read_text())
    assert set(mk["indices"]) == {"SPY", "QQQ", "DIA", "SOXX"} and mk["us"] is True
    assert sum(mk["breadth"][0][k] for k in ("up", "down", "flat")) == 9
    secs = {x["name"]: x for x in mk["tag_sectors"]}
    assert "半導體" not in secs  # 只有 2 檔：不足 3 檔的族群不列
    assert secs["ETF"]["n"] == 5 and secs["ETF"]["main"] is True
    sc = json.loads((base / "screener.json").read_text())
    ids = {s["id"] for s in sc["strategies"]}
    assert ids - us.TECH == {"insider_buy", "insider_sell", "short_high", "inst_up", "offering", "lockup_soon", "rev_growth", "eps_turn"}
    assert (base / "index" / "SPY.json").exists() and (base / "events.json").exists()

    # ---- 籌碼、基本面、重大訊息 ----
    ex = json.loads((base / "extra" / "AMD.json").read_text())
    assert [x[1] for x in ex["fil"]] == ["144", "S-3", "8-K", "10-Q"]
    assert ex["fil"][2][2] == "主管異動（8-K）" and ex["fil"][1][3] == "offer"
    assert "Jane Doe" in ex["fil"][0][5] and "7.50M" in ex["fil"][0][5]  # Form 144 內容
    assert ex["f144"][0][2] == 50000 and ex["f144"][0][4] == "2026-12-20"
    assert {i[3] for i in ex["ins"]} == {"P", "S"} and ex["ins"][0][2] == "CEO"
    assert ex["si"][-1] == ["2026-12-15", 200000, 8] and ex["sv"] and ex["sv"][0][1] == 42.5
    assert ex["lockup"] == "2026-12-28"
    f = ex["fund"]
    assert f["cols"][:4] == ["end", "rev", "gp", "op"] and f["so"] == 1000000
    q = {r[0]: r for r in f["q"]}
    assert q["2025-12-31"][1] == 130  # 第四季＝全年 460－前三季 330
    assert q["2025-06-30"][6] == 15 and q["2025-09-30"][6] == 20  # 現金流量累計數相減
    assert q["2026-03-31"][9] == 400  # 負債＝負債及權益總額－權益
    assert q["2026-03-31"][5] == 0.5
    sts = {s["id"]: s for s in sc["strategies"]}
    assert sts["insider_buy"]["rows"][0][:2] == ["AMD", "AMD"] and sts["insider_buy"]["rows"][0][5] == 1500000
    assert sts["insider_sell"]["rows"][0][5] == 7500000
    assert sts["short_high"]["rows"][0][4] == 20.0  # 200,000 / 1,000,000
    assert sts["offering"]["rows"][0][4] == "2026-12-16"
    assert sts["lockup_soon"]["rows"][0][5] == 5
    assert sts["rev_growth"]["rows"][0][4] == 50.0 and sts["eps_turn"]["rows"][0][5] == 0.5
    nv = json.loads((base / "extra" / "NVDA.json").read_text())
    assert nv["inst"] == [["2026-09-30", 2, 300.0, 3000.0]]  # FIGI 對應＋同 CUSIP 學到；選擇權不算
    assert json.loads((base / "extra" / "AAPL.json").read_text())["inst"][0][1] == 1  # 名稱對應
    evs = json.loads((base / "events.json").read_text())["stocks"]["AMD"]
    assert {e[1] for e in evs} >= {"offer", "f144", "k8", "insb", "inss"}
    nvs = json.loads((base / "stock" / "NVDA.json").read_text())
    assert any(e[1] == "split" and e[2] == "股票分割 1→4" for e in nvs["ev"])
    st = json.loads((base / "stock" / "AMD.json").read_text())
    assert any(e[1] == "lockup" and e[0] == "2026-12-28" for e in st["ev"])


def test_today_not_open(fake, monkeypatch, tmp_path):
    orig = us.requests.get

    def get(url, params=None, timeout=None, headers=None):
        if "/grouped/" in url and url.endswith("2026-12-23"):
            return Resp({}, 403)
        return orig(url, params, timeout, headers)

    monkeypatch.setattr(us.requests, "get", get)
    monkeypatch.setattr(us, "SEC_GAP", 0)
    pf = tmp_path / "twstock-settings.json"
    pf.write_text(json.dumps({"data": {"watch@us": ["AMD"], "pfTx@us": {"a": {"code": "NVDA", "type": "buy"}}}}))
    monkeypatch.setenv("US_PRIORITY_FILE", str(pf))
    us.run(days=3)
    assert not us.q("SELECT 1 FROM days WHERE date='2026-12-23'")  # 還沒開放的日子不記錄，下次再抓
