"""公開資訊觀測站 t163sb04：上市／上櫃公司綜合損益表彙總（每季、累計數，單位：千元）。

一次回傳一個市場、一季的所有公司；不同產業（一般業、銀行、證券、保險、金控、其他）各一張表，欄位名稱不同，
這裡依欄位名稱找出：營業收入、營業毛利、營業利益、歸屬母公司淨利、基本每股盈餘。
"""
from bs4 import BeautifulSoup

from .. import net
from ..utils import is_listed_code, num

URL = "https://mopsov.twse.com.tw/mops/web/ajax_t163sb04"


def _col(heads, *names):
    for n in names:
        for i, h in enumerate(heads):
            if h == n:
                return i
    return None


def parse(html):
    soup = BeautifulSoup(html, "html.parser")
    out = {}
    for tb in soup.find_all("table"):
        first = tb.find("tr")
        if not first or not first.find("th"):
            continue
        heads = [th.get_text(strip=True) for th in first.find_all("th")]
        if "公司代號" not in heads:
            continue
        ix = {
            "rev": _col(heads, "營業收入", "收益", "收入", "淨收益"),
            "gp": _col(heads, "營業毛利（毛損）淨額", "營業毛利（毛損）"),
            "op": _col(heads, "營業利益（損失）", "營業利益"),
            "ni": _col(heads, "淨利（淨損）歸屬於母公司業主", "淨利（損）歸屬於母公司業主"),
            "eps": _col(heads, "基本每股盈餘（元）", "基本每股盈餘"),
        }
        # 銀行業沒有「營業收入」：以利息淨收益＋利息以外淨損益當營收
        bank = (_col(heads, "利息淨收益"), _col(heads, "利息以外淨損益", "利息以外淨收益"))
        for tr in tb.find_all("tr"):
            tds = [td.get_text(strip=True) for td in tr.find_all("td")]
            if not tds or not is_listed_code(tds[0]):
                continue
            g = lambda k: num(tds[ix[k]]) if ix[k] is not None and ix[k] < len(tds) else None  # noqa: E731
            rev = g("rev")
            if rev is None and None not in bank and max(bank) < len(tds):
                a, b = num(tds[bank[0]]), num(tds[bank[1]])
                rev = (a or 0) + (b or 0) if a is not None or b is not None else None
            out[tds[0]] = {"rev": rev, "gp": g("gp"), "op": g("op"), "ni": g("ni"), "eps": g("eps")}
    return out


def season(market, year, q):
    """market: 'twse'／'tpex'；year：西元年；q：1～4。回傳 {代號: 累計數}，尚未公布回傳 {}。"""
    typek = "sii" if market == "twse" else "otc"
    html = net.post_text(URL, {"encodeURIComponent": 1, "step": 1, "firstin": 1, "off": 1, "isQuery": "Y",
                               "TYPEK": typek, "year": year - 1911, "season": f"{q:02d}"}, timeout=90)
    if "查詢無資料" in html and "公司代號" not in html:
        return {}
    return parse(html)
