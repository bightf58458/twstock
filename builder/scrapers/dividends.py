"""除權息資料（每股現金股利、每千股無償配股），給「資產」頁自動登記股利用。

來源：
- 證交所 TWT49U 除權除息計算結果表：「息」的「權值+息值」就是每股現金股利；
  「權」「權息」要再查 TWT49UDetail 才分得出現金股利與無償配股（「權」也可能只是現金增資）。
- 證交所 TWT48U 除權除息預告表：現金股利、無償配股率（每股）。
- 櫃買中心 exDailyQ 除權除息計算結果表：直接有現金股利、每仟股無償配股。
- 櫃買中心 prePost 除權除息預告表：現金股利、每股無償配股率。
股票股利一律存成「每千股配幾股」。
"""
import re

from .. import net
from ..utils import is_listed_code, roc_to_iso, strip_tags

TWSE = "https://www.twse.com.tw/rwd/zh/exRight/"
TPEX = "https://www.tpex.org.tw/www/zh-tw/bulletin/"


def _num(s):
    s = strip_tags(str(s or "")).replace(",", "").strip()
    m = re.match(r"^-?[\d.]+", s)
    return float(m.group(0)) if m else None


def _iso(d):
    d = strip_tags(d).strip()
    if "年" in d:
        d = re.sub(r"[年月]", "/", d).replace("日", "")
    return roc_to_iso(d)


def twse_results(start, end):
    """回傳 (確定的列, 需要查明細的列)。start/end 為 date。"""
    j = net.get_json(TWSE + "TWT49U", {"startDate": f"{start:%Y%m%d}", "endDate": f"{end:%Y%m%d}", "response": "json"}, timeout=60)
    done, pending = [], []
    for r in j.get("data") or []:
        code = strip_tags(r[1]).strip()
        if not is_listed_code(code):
            continue
        d, kind, val = _iso(r[0]), strip_tags(r[6]).strip(), _num(r[5])
        if kind == "息":
            done.append({"code": code, "date": d, "cash": val or 0, "stock": 0, "src": "twse"})
        else:
            pending.append({"code": code, "date": d})
    return done, pending


def twse_detail(code, d):
    """單一股票的除權息明細：(每股現金股利, 每千股無償配股)。"""
    j = net.get_json(TWSE + "TWT49UDetail", {"STK_NO": code, "T1": d.replace("-", ""), "response": "json"})
    for r in j.get("data") or []:
        return _num(r[2]) or 0, _num(r[4]) or 0
    return None


def twse_preview():
    j = net.get_json(TWSE + "TWT48U", {"response": "json"})
    out = []
    for r in j.get("data") or []:
        code = strip_tags(r[1]).strip()
        cash, rate = _num(r[7]), _num(r[4])
        if not is_listed_code(code) or cash is None:
            continue  # 「待公告」之類的先略過
        if cash or rate:
            out.append({"code": code, "date": _iso(r[0]), "cash": cash, "stock": round((rate or 0) * 1000, 4), "src": "twse-pre"})
    return out


def tpex_results(start, end):
    j = net.post_json(TPEX + "exDailyQ", {"startDate": f"{start:%Y/%m/%d}", "endDate": f"{end:%Y/%m/%d}", "response": "json"}, timeout=60)
    out = []
    for t in j.get("tables") or []:
        for r in t.get("data") or []:
            code = strip_tags(r[1]).strip()
            if not is_listed_code(code):
                continue
            cash, stock = _num(r[13]) or 0, _num(r[14]) or 0
            if cash or stock:
                out.append({"code": code, "date": _iso(r[0]), "cash": cash, "stock": stock, "src": "tpex"})
    return out


def tpex_preview():
    j = net.post_json(TPEX + "prePost", {"id": "", "response": "json"})
    out = []
    for t in j.get("tables") or []:
        for r in t.get("data") or []:
            code = strip_tags(r[1]).strip()
            cash, rate = _num(r[7]), _num(r[4])
            if not is_listed_code(code) or cash is None:
                continue
            if cash or rate:
                out.append({"code": code, "date": _iso(r[0]), "cash": cash, "stock": round((rate or 0) * 1000, 4), "src": "tpex-pre"})
    return out
