"""公開資訊觀測站：上市／上櫃公司每月營業收入彙總表（Big5 HTML，單位：千元）。"""
from bs4 import BeautifulSoup

from .. import net
from ..utils import int_or_none, is_listed_code, num

URL = "https://mopsov.twse.com.tw/nas/t21/{mkt}/t21sc03_{roc}_{m}_0.html"


def monthly_revenue(market, year, month):
    """market: 'twse' 或 'tpex'。回傳該月全部公司營收。"""
    mkt = "sii" if market == "twse" else "otc"
    html = net.get_text(URL.format(mkt=mkt, roc=year - 1911, m=month), encoding="cp950", timeout=60)
    soup = BeautifulSoup(html, "html.parser")
    out = []
    ym = f"{year}-{month:02d}"
    for tr in soup.find_all("tr"):
        if tr.find("table"):
            continue
        tds = [td.get_text(strip=True) for td in tr.find_all("td")]
        if len(tds) < 10 or not is_listed_code(tds[0]):
            continue
        out.append({
            "code": tds[0], "ym": ym,
            "revenue": int_or_none(tds[2]),       # 千元
            "mom": num(tds[5]), "yoy": num(tds[6]),
            "cum_revenue": int_or_none(tds[7]), "cum_yoy": num(tds[9]),
            "note": tds[10] if len(tds) > 10 and tds[10] not in ("-", "") else None,
        })
    return out
