"""證交所 ISIN 代碼表：取得上市（strMode=2）與上櫃（strMode=4）股票的產業別。"""
import re

from .. import net
from ..utils import is_listed_code

URL = "https://isin.twse.com.tw/isin/C_public.jsp"
_ROW = re.compile(r"<tr>(.*?)</tr>", re.S | re.I)
_TD = re.compile(r"<td[^>]*>(.*?)</td>", re.S | re.I)
_TAG = re.compile(r"<[^>]+>")


def industries(market):
    mode = 2 if market == "twse" else 4
    html = net.get_text(URL, {"strMode": mode}, encoding="cp950", timeout=90)
    out = {}
    for row in _ROW.findall(html):
        tds = [_TAG.sub("", t).strip() for t in _TD.findall(row)]
        if len(tds) < 5:
            continue
        parts = re.split(r"[\u3000\s]+", tds[0], maxsplit=1)
        if len(parts) != 2:
            continue
        code, name = parts
        if not is_listed_code(code):
            continue
        out[code] = {"name": name.strip(), "industry": tds[4] or ("ETF" if code.startswith("00") else "")}
    return out
