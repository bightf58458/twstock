"""臺灣證券交易所（上市）爬蟲。所有資料來自 www.twse.com.tw/rwd 的公開 JSON。"""
from .. import net
from ..utils import int_or_none, is_listed_code, num, roc_to_iso, strip_tags, ymd

BASE = "https://www.twse.com.tw/rwd/zh"


def _get(path, **params):
    params["response"] = "json"
    j = net.get_json(BASE + path, params)
    if str(j.get("stat", "")).upper() != "OK":
        return None
    return j


def _idx(fields, *names, contains=None):
    for n in names:
        if n in fields:
            return fields.index(n)
    if contains:
        for i, f in enumerate(fields):
            if contains in f:
                return i
    return None


def _table(j, must_have):
    """新版回應把資料放在 tables[]，舊版放在 fields/data；找出含指定欄位的表。"""
    if j.get("fields") and must_have in j["fields"]:
        return j["fields"], j.get("data") or []
    for t in j.get("tables") or []:
        f = t.get("fields") or []
        if must_have in f:
            return f, t.get("data") or []
    return None, []


# ---------------- 交易日 / 大盤 ----------------

def trading_days(year, month):
    """當月交易日清單（由 FMTQIK 每日市場成交資訊取得），同時回傳大盤成交金額。"""
    j = _get("/afterTrading/FMTQIK", date=f"{year}{month:02d}01")
    if not j:
        return []
    out = []
    for r in j.get("data") or []:
        out.append({
            "date": roc_to_iso(r[0]),
            "volume": int_or_none(r[1]),
            "amount": int_or_none(r[2]),
            "trades": int_or_none(r[3]),
            "taiex": num(r[4]),
            "change": num(r[5]),
        })
    return out


def index_month(year, month):
    """加權指數每日 OHLC。"""
    j = _get("/TAIEX/MI_5MINS_HIST", date=f"{year}{month:02d}01")
    if not j:
        return []
    return [
        {"date": roc_to_iso(r[0]), "open": num(r[1]), "high": num(r[2]), "low": num(r[3]), "close": num(r[4])}
        for r in j.get("data") or []
    ]


# ---------------- 個股行情 ----------------

def daily_quotes(d):
    """指定日期全部上市股票收盤行情（MI_INDEX, ALLBUT0999）。"""
    j = _get("/afterTrading/MI_INDEX", date=ymd(d), type="ALLBUT0999")
    if not j:
        return []
    f, rows = _table(j, "證券代號")
    if not f:
        return []
    i = {k: _idx(f, k) for k in ["證券代號", "證券名稱", "成交股數", "成交筆數", "成交金額", "開盤價", "最高價", "最低價", "收盤價", "漲跌(+/-)", "漲跌價差", "本益比"]}
    out = []
    for r in rows:
        code = strip_tags(r[i["證券代號"]])
        if not is_listed_code(code):
            continue
        close = num(r[i["收盤價"]])
        sign = strip_tags(r[i["漲跌(+/-)"]])
        chg = num(r[i["漲跌價差"]])
        if chg is not None and "-" in sign:
            chg = -chg
        out.append({
            "code": code,
            "name": strip_tags(r[i["證券名稱"]]),
            "open": num(r[i["開盤價"]]),
            "high": num(r[i["最高價"]]),
            "low": num(r[i["最低價"]]),
            "close": close,
            "change": chg,
            "volume": int_or_none(r[i["成交股數"]]),
            "amount": int_or_none(r[i["成交金額"]]),
            "trades": int_or_none(r[i["成交筆數"]]),
            "pe": num(r[i["本益比"]]) if i["本益比"] is not None else None,
        })
    return out


def stock_month(code, year, month):
    """單一股票某月每日成交（STOCK_DAY）。"""
    j = _get("/afterTrading/STOCK_DAY", date=f"{year}{month:02d}01", stockNo=code)
    if not j:
        return []
    out = []
    for r in j.get("data") or []:
        out.append({
            "code": code,
            "date": roc_to_iso(r[0]),
            "volume": int_or_none(r[1]),
            "amount": int_or_none(r[2]),
            "open": num(r[3]),
            "high": num(r[4]),
            "low": num(r[5]),
            "close": num(r[6]),
            "change": num(r[7]),
            "trades": int_or_none(r[8]),
        })
    return out


# ---------------- 籌碼 ----------------

def institutional(d):
    """三大法人買賣超（T86），單位：股。"""
    j = _get("/fund/T86", date=ymd(d), selectType="ALLBUT0999")
    if not j:
        return []
    f = j.get("fields") or []
    rows = j.get("data") or []
    i_code = _idx(f, "證券代號")
    i_f1 = _idx(f, "外陸資買賣超股數(不含外資自營商)", "外資買賣超股數")
    i_f2 = _idx(f, "外資自營商買賣超股數")
    i_t = _idx(f, "投信買賣超股數")
    i_d = _idx(f, "自營商買賣超股數")
    i_all = _idx(f, "三大法人買賣超股數")
    out = []
    for r in rows:
        code = strip_tags(r[i_code])
        if not is_listed_code(code):
            continue
        foreign = (int_or_none(r[i_f1]) or 0) + ((int_or_none(r[i_f2]) or 0) if i_f2 is not None else 0)
        out.append({
            "code": code,
            "foreign": foreign,
            "trust": int_or_none(r[i_t]) or 0,
            "dealer": int_or_none(r[i_d]) or 0,
            "total": int_or_none(r[i_all]) or 0,
        })
    return out


def institutional_totals(d):
    """三大法人買賣金額統計（BFI82U），單位：元。"""
    j = _get("/fund/BFI82U", type="day", dayDate=ymd(d))
    if not j:
        return []
    return [
        {"name": strip_tags(r[0]), "buy": int_or_none(r[1]), "sell": int_or_none(r[2]), "net": int_or_none(r[3])}
        for r in j.get("data") or []
    ]


def margin(d):
    """融資融券彙總（MI_MARGN），單位：張。"""
    j = _get("/marginTrading/MI_MARGN", date=ymd(d), selectType="ALL")
    if not j:
        return []
    f, rows = _table(j, "代號")
    if not f or len(f) < 15:
        return []
    out = []
    for r in rows:
        code = strip_tags(r[0])
        if not is_listed_code(code):
            continue
        out.append({
            "code": code,
            "margin_buy": int_or_none(r[2]),
            "margin_sell": int_or_none(r[3]),
            "margin_redeem": int_or_none(r[4]),
            "margin_bal": int_or_none(r[6]),
            "margin_limit": int_or_none(r[7]),
            "short_buy": int_or_none(r[8]),
            "short_sell": int_or_none(r[9]),
            "short_redeem": int_or_none(r[10]),
            "short_bal": int_or_none(r[12]),
            "offset": int_or_none(r[14]),
        })
    return out


# ---------------- 其他籌碼 / 估值 ----------------

def qfii(d):
    """外資及陸資持股（MI_QFIIS）。發行股數、外資持股數、持股比率%。"""
    j = _get("/fund/MI_QFIIS", date=ymd(d), selectType="ALLBUT0999")
    if not j:
        return []
    f = j.get("fields") or []
    ic, iss, ih, ip = _idx(f, "證券代號"), _idx(f, "發行股數"), _idx(f, "全體外資及陸資持有股數"), _idx(f, "全體外資及陸資持股比率")
    out = []
    for r in j.get("data") or []:
        code = strip_tags(r[ic])
        if is_listed_code(code):
            out.append({"code": code, "issued_shares": int_or_none(r[iss]), "qfii_shares": int_or_none(r[ih]), "qfii_pct": num(r[ip])})
    return out


def sbl(d):
    """融券／借券賣出餘額（TWT93U），借券賣出當日賣出與當日餘額，單位：股。"""
    j = _get("/marginTrading/TWT93U", date=ymd(d))
    if not j:
        return []
    f = j.get("fields") or []
    if len(f) < 13:
        return []
    out = []
    for r in j.get("data") or []:
        code = strip_tags(r[0])
        if is_listed_code(code):
            out.append({"code": code, "sbl_sell": int_or_none(r[9]), "sbl_bal": int_or_none(r[12])})
    return out


def daytrade(d):
    """現股當沖（TWTB4U）。回傳 (個股列表, 市場當沖成交股數占比%)。"""
    j = _get("/dayTrading/TWTB4U", date=ymd(d), stockNo="", selectType="All")
    if not j:
        return [], None
    ratio = None
    rows = []
    for t in j.get("tables") or []:
        f = t.get("fields") or []
        data = t.get("data") or []
        if "證券代號" in f:
            ic, iv = f.index("證券代號"), _idx(f, "當日沖銷交易成交股數")
            for r in data:
                code = strip_tags(r[ic])
                if is_listed_code(code):
                    rows.append({"code": code, "dt_volume": int_or_none(r[iv])})
        elif f and data and "占市場比重" in f[1]:
            ratio = num(data[0][1])
    return rows, ratio


def valuation(d):
    """本益比、殖利率、股價淨值比（BWIBBU_d）。"""
    j = _get("/afterTrading/BWIBBU_d", date=ymd(d), selectType="ALL")
    if not j:
        return []
    f = j.get("fields") or []
    ic, iy, ipe, ipb = _idx(f, "證券代號"), _idx(f, "殖利率(%)"), _idx(f, "本益比"), _idx(f, "股價淨值比")
    out = []
    for r in j.get("data") or []:
        code = strip_tags(r[ic])
        if is_listed_code(code):
            out.append({"code": code, "pe": num(r[ipe]), "pb": num(r[ipb]), "dy": num(r[iy])})
    return out
