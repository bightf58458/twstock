"""證券櫃檯買賣中心（上櫃）爬蟲。使用 www.tpex.org.tw/www/zh-tw 的 JSON 介面（POST）。"""
import logging

from .. import net
from ..utils import int_or_none, is_listed_code, num, roc_to_iso, slash, strip_tags

log = logging.getLogger("twstock.tpex")
BASE = "https://www.tpex.org.tw/www/zh-tw"


def _post(path, **data):
    data.setdefault("id", "")
    data["response"] = "json"
    j = net.post_json(BASE + path, data, headers={"Referer": "https://www.tpex.org.tw/"})
    if str(j.get("stat", "")).lower() != "ok":
        return None
    return j


def _first_table(j):
    for t in j.get("tables") or []:
        if t.get("fields"):
            return t["fields"], t.get("data") or []
    return [], []


def _col(fields, name):
    return fields.index(name) if name in fields else None


def daily_quotes(d):
    j = _post("/afterTrading/dailyQuotes", date=slash(d))
    if not j:
        return []
    f, rows = _first_table(j)
    c = {k: _col(f, k) for k in ["代號", "名稱", "收盤", "漲跌", "開盤", "最高", "最低", "成交股數", "成交金額(元)", "成交筆數"]}
    out = []
    for r in rows:
        code = strip_tags(r[c["代號"]])
        if not is_listed_code(code):
            continue
        out.append({
            "code": code,
            "name": strip_tags(r[c["名稱"]]),
            "open": num(r[c["開盤"]]),
            "high": num(r[c["最高"]]),
            "low": num(r[c["最低"]]),
            "close": num(r[c["收盤"]]),
            "change": num(r[c["漲跌"]]),
            "volume": int_or_none(r[c["成交股數"]]),
            "amount": int_or_none(r[c["成交金額(元)"]]),
            "trades": int_or_none(r[c["成交筆數"]]),
            "pe": None,
        })
    return out


def stock_month(code, year, month):
    j = _post("/afterTrading/tradingStock", code=code, date=f"{year}/{month:02d}/01")
    if not j:
        return []
    f, rows = _first_table(j)
    out = []
    for r in rows:
        vol = num(r[1])  # 張
        amt = num(r[2])  # 仟元
        out.append({
            "code": code,
            "date": roc_to_iso(r[0]),
            "volume": int(vol * 1000) if vol is not None else None,
            "amount": int(amt * 1000) if amt is not None else None,
            "open": num(r[3]),
            "high": num(r[4]),
            "low": num(r[5]),
            "close": num(r[6]),
            "change": num(r[7]),
            "trades": int_or_none(r[8]),
        })
    return out


def index_month(year, month):
    j = _post("/indexInfo/inx", date=f"{year}/{month:02d}/01")
    if not j:
        return []
    _, rows = _first_table(j)
    return [
        {"date": roc_to_iso(r[0]), "open": num(r[1]), "high": num(r[2]), "low": num(r[3]), "close": num(r[4])}
        for r in rows
    ]


def institutional(d):
    """三大法人（上櫃），單位：股。
    欄位順序：外資(不含自營) 2-4、外資自營 5-7、外資合計 8-10、投信 11-13、
    自營(自行) 14-16、自營(避險) 17-19、自營合計 20-22、三大法人合計 23。"""
    j = _post("/insti/dailyTrade", type="Daily", sect="EW", date=slash(d))
    if not j:
        return []
    f, rows = _first_table(j)
    if len(f) < 24:
        log.warning("櫃買三大法人欄位數異常：%s", len(f))
        return []
    out = []
    for r in rows:
        code = strip_tags(r[0])
        if not is_listed_code(code):
            continue
        out.append({
            "code": code,
            "foreign": int_or_none(r[10]) or 0,
            "trust": int_or_none(r[13]) or 0,
            "dealer": int_or_none(r[22]) or 0,
            "total": int_or_none(r[23]) or 0,
        })
    return out


def margin(d):
    """融資融券餘額（上櫃），單位：張。"""
    j = _post("/margin/balance", date=slash(d))
    if not j:
        return []
    f, rows = _first_table(j)
    c = {k: _col(f, k) for k in ["代號", "資買", "資賣", "現償", "資餘額", "資限額", "券賣", "券買", "券償", "券餘額", "資券相抵(張)"]}
    if c["代號"] is None or c["資餘額"] is None:
        return []
    out = []
    for r in rows:
        code = strip_tags(r[c["代號"]])
        if not is_listed_code(code):
            continue
        g = lambda k: int_or_none(r[c[k]]) if c[k] is not None else None  # noqa: E731
        out.append({
            "code": code,
            "margin_buy": g("資買"),
            "margin_sell": g("資賣"),
            "margin_redeem": g("現償"),
            "margin_bal": g("資餘額"),
            "margin_limit": g("資限額"),
            "short_buy": g("券買"),
            "short_sell": g("券賣"),
            "short_redeem": g("券償"),
            "short_bal": g("券餘額"),
            "offset": g("資券相抵(張)"),
        })
    return out


# ---------------- 其他籌碼 / 估值 ----------------

def _rows_by(j, code_field):
    for t in j.get("tables") or []:
        f = t.get("fields") or []
        if code_field in f:
            return f, t.get("data") or []
    return [], []


def qfii(d):
    j = _post("/insti/qfii", date=slash(d))
    if not j:
        return []
    f, rows = _rows_by(j, "代號")
    ic = f.index("代號")
    iss = next((i for i, x in enumerate(f) if x.startswith("發行股數")), None)
    ih = next((i for i, x in enumerate(f) if x.startswith("僑外資及陸資持有股數")), None)
    ip = next((i for i, x in enumerate(f) if x.startswith("僑外資及陸資持股比率")), None)
    out = []
    for r in rows:
        code = strip_tags(r[ic])
        if is_listed_code(code):
            out.append({"code": code, "issued_shares": int_or_none(r[iss]), "qfii_shares": int_or_none(r[ih]), "qfii_pct": num(r[ip])})
    return out


def sbl(d):
    j = _post("/margin/sbl", date=slash(d))
    if not j:
        return []
    f, rows = _rows_by(j, "股票代號")
    if len(f) < 13:
        return []
    out = []
    for r in rows:
        code = strip_tags(r[0])
        if is_listed_code(code):
            out.append({"code": code, "sbl_sell": int_or_none(r[9]), "sbl_bal": int_or_none(r[12])})
    return out


def daytrade(d):
    j = _post("/intraday/stat", date=slash(d), type="Daily")
    if not j:
        return [], None
    ratio, rows = None, []
    for t in j.get("tables") or []:
        f = t.get("fields") or []
        data = t.get("data") or []
        if "證券代號" in f:
            ic, iv = f.index("證券代號"), f.index("當日沖銷交易成交股數")
            for r in data:
                code = strip_tags(r[ic])
                if is_listed_code(code):
                    rows.append({"code": code, "dt_volume": int_or_none(r[iv])})
        elif f and data and "占市場比重" in f[1]:
            ratio = num(data[0][1])
    return rows, ratio


def valuation(d):
    j = _post("/afterTrading/peQryDate", date=slash(d))
    if not j:
        return []
    f, rows = _rows_by(j, "股票代號")
    c = {k: (f.index(k) if k in f else None) for k in ["股票代號", "本益比", "殖利率(%)", "股價淨值比"]}
    out = []
    for r in rows:
        code = strip_tags(r[c["股票代號"]])
        if is_listed_code(code):
            out.append({"code": code, "pe": num(r[c["本益比"]]), "pb": num(r[c["股價淨值比"]]), "dy": num(r[c["殖利率(%)"]])})
    return out
