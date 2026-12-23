"""臺灣集中保管結算所：集保戶股權分散表。

- 開放資料（每週全部股票最新一期）：opendata.tdcc.com.tw/getOD.ashx?id=1-5
- 歷史查詢（單一股票、近一年各週）：www.tdcc.com.tw/portal/zh/smWeb/qryStock
"""
import csv
import io

from bs4 import BeautifulSoup

from .. import net
from ..utils import int_or_none, num

OPEN_URL = "https://opendata.tdcc.com.tw/getOD.ashx?id=1-5"
QRY_URL = "https://www.tdcc.com.tw/portal/zh/smWeb/qryStock"

# 持股分級 1~15 的說明（股數）
LEVELS = {
    1: "1-999", 2: "1-5張", 3: "5-10張", 4: "10-15張", 5: "15-20張", 6: "20-30張",
    7: "30-40張", 8: "40-50張", 9: "50-100張", 10: "100-200張", 11: "200-400張",
    12: "400-600張", 13: "600-800張", 14: "800-1000張", 15: "1000張以上",
    16: "差異數調整", 17: "合計",
}


def latest_all():
    """回傳最新一期所有股票的分散表列。"""
    text = net.get_text(OPEN_URL, timeout=60)
    text = text.lstrip("\ufeff")
    reader = csv.reader(io.StringIO(text))
    header = next(reader, None)
    out = []
    for r in reader:
        if len(r) < 6:
            continue
        lv = int_or_none(r[2])
        if lv is None:
            continue
        d = r[0].strip()
        out.append({
            "date": f"{d[:4]}-{d[4:6]}-{d[6:8]}",
            "code": r[1].strip(),
            "level": lv,
            "holders": int_or_none(r[3]),
            "shares": int_or_none(r[4]),
            "pct": num(r[5]),
        })
    return out


def _form():
    html = net.get_text(QRY_URL)
    soup = BeautifulSoup(html, "html.parser")
    form = soup.find("form")
    fields = {i.get("name"): i.get("value", "") for i in form.find_all("input") if i.get("name") and i.get("type") != "radio"}
    dates = [o.get("value") for o in soup.select("select[name=scaDate] option") if o.get("value")]
    return fields, dates


def available_dates():
    """可查詢的週資料日期（YYYYMMDD，新到舊，約一年）。"""
    _, dates = _form()
    return dates


def stock_week(code, yyyymmdd):
    """查詢單一股票某一週的分散表。"""
    fields, _ = _form()
    fields.update({"scaDate": yyyymmdd, "sqlMethod": "StockNo", "stockNo": code, "stockName": "", "method": "submit"})
    html = net.post_text(QRY_URL, fields)
    soup = BeautifulSoup(html, "html.parser")
    table = soup.select_one("table.table")
    if not table:
        return []
    d = f"{yyyymmdd[:4]}-{yyyymmdd[4:6]}-{yyyymmdd[6:8]}"
    out = []
    for tr in table.find_all("tr"):
        tds = [td.get_text(strip=True) for td in tr.find_all("td")]
        if len(tds) < 5:
            continue
        lv = int_or_none(tds[0])
        if lv is None:
            if "合計" in tds[1]:
                lv = 17
            else:
                continue
        out.append({
            "date": d, "code": code, "level": lv,
            "holders": int_or_none(tds[2]), "shares": int_or_none(tds[3]), "pct": num(tds[4]),
        })
    # 表格只有 1~15、差異數調整、合計；若合計列沒有序號，依序校正
    return out
