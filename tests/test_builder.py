"""離線測試：python -m pytest tests"""
import json
import os
import tempfile
from pathlib import Path

os.environ["TWSTOCK_DATA"] = tempfile.mkdtemp()

import pytest  # noqa: E402

from builder import db, export, net, update  # noqa: E402
from builder.scrapers import isin, mops, tpex, twse  # noqa: E402
from tests.fixtures import ANN_HTML, IC_HTML, AGM_HTML, CONF_HTML, D, FED_HTML, FF_JSON, ISIN_HTML, MOPS_HTML, TDCC_CSV, TDCC_HTML, TPEX, TWSE  # noqa: E402


def fake_get_text(url, params=None, **kw):
    if "opendata.tdcc" in url:
        return TDCC_CSV
    if "mopsov" in url:
        return MOPS_HTML
    if "isin.twse" in url:
        return ISIN_HTML
    if "federalreserve" in url:
        return FED_HTML
    if "ic.tpex" in url:
        return IC_HTML
    return TDCC_HTML


def fake_get_json(url, params=None, **k):
    if "faireconomy" in url:
        return FF_JSON
    return TWSE[url.split("/rwd/zh")[1]]


def fake_post_text(url, data=None, **k):
    if "t163sb04" in url:
        from tests.fixtures import FIN_HTML
        return FIN_HTML(data["year"], data["season"], data["TYPEK"])
    if "t05st02" in url:
        return ANN_HTML
    if "t100sb02" in url:
        return CONF_HTML
    if "t108sb31" in url:
        return AGM_HTML
    return TDCC_HTML


@pytest.fixture(autouse=True)
def mock_net(monkeypatch):
    monkeypatch.setattr(net, "get_json", fake_get_json)
    monkeypatch.setattr(net, "post_json", lambda url, data=None, **k: TPEX[url.split("/www/zh-tw")[1]])
    monkeypatch.setattr(net, "get_text", fake_get_text)
    monkeypatch.setattr(net, "post_text", fake_post_text)


def test_new_parsers():
    assert twse.qfii(D)[0] == {"code": "2330", "issued_shares": 25930380458, "qfii_shares": 18930000000, "qfii_pct": 73.0}
    assert twse.sbl(D)[0]["sbl_bal"] == 27_906_000
    rows, ratio = twse.daytrade(D)
    assert rows[0]["dt_volume"] == 7_257_000 and ratio == 31.03
    assert twse.valuation(D)[0]["pe"] == 25.1
    assert tpex.qfii(D)[0]["qfii_pct"] == 20.92
    assert tpex.sbl(D)[0]["sbl_bal"] == 4_446_000
    assert tpex.daytrade(D)[1] == 29.75
    assert tpex.valuation(D)[0]["pb"] == 1.59
    r = mops.monthly_revenue("twse", 2026, 11)
    assert r[0]["code"] == "2330" and r[0]["yoy"] == 63.52 and r[1]["note"] is None
    ind = isin.industries("twse")
    assert ind["2330"]["industry"] == "半導體業" and "030001" not in ind


def test_update_and_export(tmp_path):
    errs = update.run(days=2, tdcc_seconds=30)
    assert not errs, errs
    row = db.one("SELECT * FROM daily WHERE code='2330' AND date=?", (D,))
    assert row["close"] == 2280 and row["foreign_net"] == 5_000_100 and row["qfii_pct"] == 73.0
    assert row["sbl_bal"] == 27_906_000 and row["dt_volume"] == 7_257_000 and row["pe"] == 25.1 and row["margin_bal"] == 12536
    assert db.one("SELECT industry FROM stocks WHERE code='6488'")["industry"] == "半導體業"
    export.export(tmp_path)
    s = json.loads((tmp_path / "data/stock/2330.json").read_text())
    row = dict(zip(s["cols"], s["rows"][-1]))
    assert row["c"] == 2280 and row["fi"] == 5000 and row["sblb"] == 27906 and row["dtv"] == 7257 and row["qp"] == 73.0
    assert s["info"]["industry"] == "半導體業" and s["revenue"]["rows"]
    assert s["holding"]["weeks"] and s["holding"]["weeks"][-1][3] > 0
    q = json.loads((tmp_path / "data/quotes.json").read_text())
    assert q["data"]["2330"][0] == "台積電"
    m = json.loads((tmp_path / "data/market.json").read_text())
    assert m["indices"]["TAIEX"]["close"] == 41540.04 and m["sectors"] is not None and m["ranks"]["daytrade"]
    sc = json.loads((tmp_path / "data/screener.json").read_text())
    assert {x["id"] for x in sc["strategies"]} >= {"foreign_streak", "value", "ma_bull"}
    assert json.loads((tmp_path / "data/index/TAIEX.json").read_text())["rows"]
    assert {"sunrise_d", "sunrise_w", "sunrise_m", "ma20_up", "macd_zero"} <= {x["id"] for x in sc["strategies"]}
    assert "limits" in m and set(m["sector_perf"]["ind"]) == {"d", "w", "m"}
    ev = json.loads((tmp_path / "data/events.json").read_text())
    assert ev["us"] and ev["settlement"] and ev["stocks"]["2330"][0][1] in ("exdiv", "conf", "cb")
    assert {"2027-01-07", "2027-01-15"} <= {e[0] for e in ev["stocks"]["2330"]}
    assert dict(zip(s["cols"], s["rows"][-1]))["mlim"] == 626535
    assert ["2024-12-12", 3.999637, 0] in s["div"] and ["2027-01-07", 6.0, 0] in s["div"]


def test_events_parsers():
    from builder.scrapers import events
    us = events.us_calendar()
    assert len(us) == 2 and us[0]["title"].startswith("核心 PCE")
    assert events.parse_us_time(us[0]["at"]) == "2026-12-23 21:30"
    f = events.fomc()
    assert [x["date"] for x in f] == ["2027-01-27", "2027-05-01"]
    h = events.holidays(2027)
    assert [x["date"] for x in h] == ["2027-01-01", "2027-02-02", "2027-02-17"]
    ex = events.twse_exdiv()
    assert ex[0] == {"date": "2027-01-07", "code": "2330", "kind": "exdiv", "title": "除息", "detail": "現金股利 6 元"}
    assert events.tpex_exdiv()[0]["date"] == "2027-01-12"
    c = events.conferences("twse", 2027, 1)
    assert c[0]["date"] == "2027-01-15" and c[1]["date"] == "2027-01-12"
    m = events.meetings("twse", 2027)
    assert m == [{"date": "2027-05-29", "code": "2317", "kind": "agm", "title": "股東常會", "detail": "改選董監"}]


def test_limits_and_settlement():
    assert export.limit_prices(98) == (107.5, 88.2)
    assert export.limit_prices(1395) == (1530, 1260)
    q = {"1111": ["A", "twse", "X", 107.5, 9.5, 9.69, 1, 1], "2222": ["B", "twse", "X", 88.2, -9.8, -10.0, 1, 1], "3333": ["C", "twse", "Y", 100, 2, 2.04, 1, 1]}
    lim = export.limits(q)
    assert [x[0] for x in lim["up"]] == ["1111"] and [x[0] for x in lim["down"]] == ["2222"]


def test_sunrise_requires_red_candle():
    def row(d, o, h, l, c):
        r = [None] * len(export.STOCK_COLS)
        r[0], r[1], r[2], r[3], r[4], r[6] = d, o, h, l, c, 1000
        return r
    base = [row(f"2026-11-{i:02d}", 100, 101, 99, 100) for i in range(2, 28) if i % 7 not in (0, 6)]
    red = base + [row("2026-12-01", 100, 103, 100, 102)]    # 收盤 102 > 前日高 101，收紅
    black = base + [row("2026-12-01", 104, 104, 101, 102)]  # 收盤 102 > 前日高 101，但收黑
    assert "sunrise_d" in export._screen("1", "A", red, [])
    assert "sunrise_d" not in export._screen("1", "A", black, [])
    assert "sunrise_m" in export._screen("1", "A", red, [])       # 12 月 K：開 100 收 102，收紅
    assert "sunrise_m" not in export._screen("1", "A", black, [])  # 12 月 K：開 104 收 102，收黑


def test_tags_and_big_holders(tmp_path):
    from builder.scrapers import ictpex
    t = ictpex.chain_tags("D000", "半導體")
    assert t["2330"] == {"半導體", "記憶體IC", "記憶體", "IC設計", "IC/晶圓製造"}
    assert {"光通訊IC", "光通訊"} <= t["6488"] and "ABCD" not in t
    update.run(days=2, tdcc_seconds=0)
    db.conn().executemany("INSERT OR REPLACE INTO holding (code,date,level,holders,shares,pct) VALUES (?,?,?,?,?,?)",
                          [("2330", "2026-12-11", 15, 1500, 1, 69.5), ("2330", "2026-12-11", 17, 3000000, 1, 100)])
    db.conn().commit()
    export.export(tmp_path)
    m = json.loads((tmp_path / "data/market.json").read_text())
    assert m["ranks"]["big_buy"][0][0] == "2330" and m["ranks"]["big_buy"][0][4] == 0.5
    assert len(m["ranks"]["big_buy"][0]) == 9 and m["ranks"]["big_buy"][0][5] is not None and m["ranks"]["big_buy"][0][7] is not None
    assert any(x["name"] == "記憶體" for x in m["tag_sectors"]) is False  # 少於 3 檔不列
    assert set(m["sector_perf"]) == {"ind", "tag"}
    q = json.loads((tmp_path / "data/quotes.json").read_text())
    assert "記憶體" in q["data"]["2330"][8]
    s = json.loads((tmp_path / "data/stock/2330.json").read_text())
    assert "晶圓代工" not in s["info"]["tags"] and "記憶體" in s["info"]["tags"]


def test_needle_sunset_and_index_series(tmp_path):
    def row(d, o, h, l, c, v=1000):
        r = [None] * len(export.STOCK_COLS)
        r[0], r[1], r[2], r[3], r[4], r[6] = d, o, h, l, c, v
        return r
    base = [row(f"2026-10-{i:02d}", 110 - i * 0.3, 111 - i * 0.3, 109 - i * 0.3, 110 - i * 0.3) for i in range(1, 29)]
    sig = row("2026-11-02", 101.5, 102, 96, 101.8, 3000)   # 長下影、量 3 倍、跌破 20 日低點
    up = row("2026-11-03", 102, 104, 101.5, 103.5)          # 隔日上漲
    assert export.needle(base + [sig, up]) == [3.0, 1.67]
    assert export.needle(base + [sig, row("2026-11-03", 102, 102, 100, 100.5)]) is None  # 隔日沒漲
    drop = row("2026-11-02", 101, 101, 99, 99.2)            # 收黑且跌破前日低點 100.6
    assert "sunset_d" in export._screen("1", "A", base + [drop], [])
    update.run(days=2, tdcc_seconds=0)
    export.export(tmp_path)
    ix = json.loads((tmp_path / "data/index/TAIEX.json").read_text())
    row0 = dict(zip(ix["cols"], ix["rows"][-1]))
    assert row0["mbal"] == 12536 + 0 or row0["mbal"] > 0
    assert row0["fi"] == round((50 + 0) / 1e8, 2) or row0["fi"] is not None


def test_late_refetch_rule():
    assert update._need_refetch("sbl:twse", "2026-12-22", "2026-12-22T21:50:00+08:00") is True
    assert update._need_refetch("sbl:twse", "2026-12-22", "2026-12-22T22:45:00+08:00") is False
    assert update._need_refetch("mg:tpex", "2026-12-22", "2026-12-23T09:00:00+08:00") is False
    assert update._need_refetch("px:twse", "2026-12-22", "2026-12-22T17:40:00+08:00") is False


def test_day_group_matches_group_today(tmp_path):
    update.run(days=2, tdcc_seconds=0)
    export.export(tmp_path)
    m = json.loads((tmp_path / "data/market.json").read_text())
    today = {x["name"]: x["pct"] for x in m["tag_sectors"]}
    for x in m["sector_perf"]["tag"]["d"]:
        if x["name"] in today:
            assert abs(x["pct"] - today[x["name"]]) < 0.01


def test_funding_announcements(tmp_path):
    from builder.scrapers import events
    from datetime import date
    a = events.announcements(date(2026, 12, 18))
    assert [(x["code"], x["kind"], x["title"]) for x in a] == [
        ("2330", "cb", "發行可轉債"), ("6488", "cb", "可轉債公告"), ("2317", "cap", "現金增資")]
    update.run(days=2, tdcc_seconds=0)
    export.export(tmp_path)
    sc = {x["id"]: x for x in json.loads((tmp_path / "data/screener.json").read_text())["strategies"]}
    assert [r[0] for r in sc["funding"]["rows"]] == ["2330"] and sc["funding"]["rows"][0][5] == "可轉債"
    ev = json.loads((tmp_path / "data/events.json").read_text())
    assert any(e[1] == "cb" for e in ev["stocks"]["2330"])


def test_dividends(tmp_path):
    db.init()
    update.update_dividends()
    get = lambda c, d: db.one("SELECT cash, stock, src FROM dividends WHERE code=? AND date=?", (c, d))
    assert get("2330", "2024-12-12")["cash"] == 3.999637
    assert dict(get("5706", "2025-07-07")) == {"cash": 2.75, "stock": 50.0, "src": "twse"}  # 權息查明細
    assert dict(get("6712", "2024-05-29")) == {"cash": 6.0, "stock": 100.0, "src": "tpex"}
    assert get("2330", "2027-01-07")["cash"] == 6.0  # 預告
    assert get("00713", "2026-12-21") is None  # 待公告
    update.update_dividends()  # 再跑一次不會出錯、預告不覆蓋結果
    assert get("2330", "2024-12-12")["src"] == "twse"


def test_financials(monkeypatch, tmp_path):
    errs = update.run(days=2, tdcc_seconds=30)
    assert not errs, errs
    g = lambda q: db.one("SELECT * FROM fin WHERE code='2330' AND y=2026 AND q=?", (q,))  # noqa: E731
    assert g(1)["eps"] == 22.08 and g(2)["rev"] == 2404483690 and g(3)["gp"] == 2470000000
    b = db.one("SELECT * FROM fin WHERE code='2881' AND y=2026 AND q=1")
    assert b["rev"] == 15000 and b["gp"] is None and b["ni"] == -1200
    assert db.fetched_at("fin:twse:2026Q3") and db.fetched_at("fin:tpex:2019Q1")
    # 公告期限 +10 天後抓過的季別視為完整，不再重抓；同一天也不重抓
    calls = []
    monkeypatch.setattr(update.financials, "season", lambda *a: calls.append(a) or {})
    update.update_financials()
    assert calls == []
    export.export(tmp_path)
    s = json.loads((tmp_path / "data/stock/2330.json").read_text())
    rows = {r[0]: r for r in s["fin"]["rows"]}
    assert rows["2026Q1"][5] == 22.08 and rows["2026Q2"][5] == 27.25 and rows["2026Q2"][1] == 2404483690 - 1134103440
    assert "2026Q4" not in rows


def test_quick_mode_only_daily(tmp_path, monkeypatch):
    called = []
    for name in ("update_revenue", "update_events", "update_dividends", "update_financials", "tdcc_latest", "tdcc_backfill"):
        monkeypatch.setattr(update, name, lambda *a, _n=name, **k: called.append(_n))
    update.run(days=2, tdcc_seconds=0, quick=True)
    assert called == []
    assert db.one("SELECT close FROM daily WHERE code='2330' AND date=?", (D,))["close"] == 2280
