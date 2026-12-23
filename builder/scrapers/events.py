"""行事曆類資料：美國經濟數據、FOMC、台股休市日、除權息、法說會、股東會。"""
import re
from datetime import date, datetime

from bs4 import BeautifulSoup

from .. import net
from ..utils import is_listed_code, roc_to_iso, strip_tags

# ---------------- 美國 ----------------

FF_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"
FOMC_URL = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"

# 常見數據的中文名稱（其餘保留英文）
US_NAMES = {
    "CPI": "消費者物價指數 CPI", "Core CPI": "核心 CPI", "PPI": "生產者物價指數 PPI", "Core PPI": "核心 PPI",
    "Non-Farm Employment Change": "非農就業人數", "Unemployment Rate": "失業率", "Average Hourly Earnings": "平均時薪",
    "Federal Funds Rate": "聯準會利率決策", "FOMC Statement": "FOMC 聲明", "FOMC Press Conference": "FOMC 記者會",
    "FOMC Meeting Minutes": "FOMC 會議紀要", "Core PCE Price Index": "核心 PCE 物價指數", "PCE Price Index": "PCE 物價指數",
    "GDP": "GDP", "Advance GDP": "GDP 初值", "Prelim GDP": "GDP 修正值", "Final GDP": "GDP 終值",
    "Retail Sales": "零售銷售", "Core Retail Sales": "核心零售銷售", "ISM Manufacturing PMI": "ISM 製造業 PMI",
    "ISM Services PMI": "ISM 服務業 PMI", "JOLTS Job Openings": "JOLTS 職缺", "Unemployment Claims": "初領失業救濟金人數",
    "CB Consumer Confidence": "諮商會消費者信心", "Prelim UoM Consumer Sentiment": "密大消費者信心初值",
    "ADP Non-Farm Employment Change": "ADP 就業人數", "Fed Chair Powell Speaks": "聯準會主席談話",
}


def _zh(title):
    base = re.sub(r"\s+(m/m|y/y|q/q)$", "", title)
    suffix = title[len(base):].strip()
    name = US_NAMES.get(base)
    if not name and base.startswith("Fed Chair"):
        name = "聯準會主席談話"
    return f"{name}（{suffix}）" if name and suffix else (name or title)


def us_calendar():
    """本週美國「高影響」經濟數據（ForexFactory 公開行事曆）。"""
    rows = net.get_json(FF_URL, timeout=30)
    out = []
    for r in rows:
        if r.get("country") != "USD" or r.get("impact") != "High":
            continue
        out.append({"at": r["date"], "title": _zh(r["title"]), "title_en": r["title"],
                    "forecast": r.get("forecast") or "", "previous": r.get("previous") or ""})
    return out


MONTHS = {m: i for i, m in enumerate(["January", "February", "March", "April", "May", "June", "July", "August",
                                      "September", "October", "November", "December"], 1)}


def fomc():
    """聯準會 FOMC 會議（取決議日，即會議最後一天）。"""
    html = net.get_text(FOMC_URL, timeout=30)
    soup = BeautifulSoup(html, "html.parser")
    out = []
    for panel in soup.select(".panel"):
        h = panel.select_one(".panel-heading")
        m = re.search(r"(\d{4}) FOMC Meetings", h.get_text() if h else "")
        if not m:
            continue
        year = int(m.group(1))
        for mt in panel.select(".fomc-meeting"):
            mon = (mt.select_one(".fomc-meeting__month") or {}).get_text(strip=True) if mt.select_one(".fomc-meeting__month") else ""
            day = (mt.select_one(".fomc-meeting__date") or {}).get_text(strip=True) if mt.select_one(".fomc-meeting__date") else ""
            if "notation" in day.lower() or not mon or not day:
                continue
            last_mon = mon.split("/")[-1]
            mnum = MONTHS.get(last_mon) or next((v for k, v in MONTHS.items() if k.startswith(last_mon[:3])), None)
            dnum = re.findall(r"\d+", day)
            if not mnum or not dnum:
                continue
            out.append({"date": date(year, mnum, int(dnum[-1])).isoformat(), "title": "FOMC 利率決議",
                        "detail": f"{mon} {day}".replace("*", "（含經濟預測）")})
    return out


# ---------------- 台股 ----------------

def holidays(year):
    """證交所市場開休市日期：回傳休市日清單。"""
    j = net.get_json("https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule",
                     {"date": f"{year}0101", "response": "json"})
    out = []
    for r in j.get("data") or []:
        d, name, desc = r[0], r[1], r[2] if len(r) > 2 else ""
        text = name + desc
        if "開始交易" in name or "最後交易" in name:
            continue
        if "放假" in text or "無交易" in text or "休市" in text or "停止" in text:
            out.append({"date": d, "name": name.strip()})
    return out


def twse_exdiv():
    j = net.get_json("https://www.twse.com.tw/rwd/zh/exRight/TWT48U", {"response": "json"})
    out = []
    for r in j.get("data") or []:
        code = strip_tags(r[1])
        if not is_listed_code(code):
            continue
        d = re.sub(r"[年月]", "/", r[0]).replace("日", "")
        cash = strip_tags(r[7])
        out.append({"date": roc_to_iso(d), "code": code, "kind": "exdiv",
                    "title": "除" + strip_tags(r[3]), "detail": f"現金股利 {float(cash):g} 元" if re.match(r"^[\d.]+$", cash) and float(cash) else ""})
    return out


def tpex_exdiv():
    j = net.post_json("https://www.tpex.org.tw/www/zh-tw/bulletin/prePost", {"id": "", "response": "json"})
    out = []
    for t in j.get("tables") or []:
        for r in t.get("data") or []:
            code = strip_tags(r[1])
            if not is_listed_code(code):
                continue
            cash = strip_tags(r[7])
            out.append({"date": roc_to_iso(r[0]), "code": code, "kind": "exdiv", "title": strip_tags(r[3]),
                        "detail": f"現金股利 {float(cash):g} 元" if re.match(r"^[\d.]+$", cash) and float(cash) else ""})
    return out


MOPS = "https://mopsov.twse.com.tw/mops/web/"


def _rows(html):
    soup = BeautifulSoup(html, "html.parser")
    for tr in soup.find_all("tr"):
        if tr.find("table"):
            continue
        yield [td.get_text(" ", strip=True) for td in tr.find_all("td")]


def conferences(market, year, month):
    """法人說明會（公開資訊觀測站 t100sb02_1）。"""
    html = net.post_text(MOPS + "ajax_t100sb02_1", {
        "encodeURIComponent": "1", "step": "1", "firstin": "1", "off": "1",
        "TYPEK": "sii" if market == "twse" else "otc", "year": str(year - 1911), "month": f"{month:02d}", "co_id": ""}, timeout=60)
    out = []
    for tds in _rows(html):
        if len(tds) < 6 or not is_listed_code(tds[0]):
            continue
        m = re.match(r"(\d+/\d+/\d+)", tds[2])
        if not m:
            continue
        out.append({"date": roc_to_iso(m.group(1)), "code": tds[0], "kind": "conf", "title": "法說會",
                    "detail": f"{tds[3]} {tds[4]}".strip()[:60]})
    return out


def meetings(market, year):
    """股東常會／臨時會（公開資訊觀測站 t108sb31）。"""
    html = net.post_text(MOPS + "ajax_t108sb31", {
        "run": "", "step": "1", "TYPEK": "sii" if market == "twse" else "otc", "YEAR": str(year - 1911),
        "co_id1": "", "co_id2": "", "MONTH": "all", "SDAY": "", "EDAY": "", "SK": "1", "firstin": "true"}, timeout=90)
    out = []
    for tds in _rows(html):
        if len(tds) < 5 or not is_listed_code(tds[0]):
            continue
        if not re.match(r"\d+/\d+/\d+$", tds[4]):
            continue
        out.append({"date": roc_to_iso(tds[4]), "code": tds[0], "kind": "agm",
                    "title": "股東常會" if "常" in tds[3] else "股東臨時會", "detail": ("改選董監" if len(tds) > 10 and tds[10] == "是" else "")})
    return out


def parse_us_time(at):
    """ISO 時間（含時區）→ 台北時間 'YYYY-MM-DD HH:MM'。"""
    from ..config import TZ
    return datetime.fromisoformat(at).astimezone(TZ).strftime("%Y-%m-%d %H:%M")


# ---------------- 籌資類重大訊息（CB、海外存託憑證、公司債、現金增資） ----------------

_KIND_RULES = [
    ("gdr", re.compile(r"存託憑證|GDR|海外.{0,12}(轉換|交換)公司債|ECB")),
    ("cb", re.compile(r"(轉換|交換)公司債|可轉債|可轉換公司債")),
    ("bond", re.compile(r"公司債|綠色債券|永續發展債券|社會責任債券")),
    ("cap", re.compile(r"現金增資")),
]
# 只是幫子公司／孫公司代為公告、或是買賣他人債券，不算公司本身籌資
_NOT_SELF = re.compile(r"代.{0,20}(子公司|孫公司)|代.{1,20}公告|子公司.{0,10}(代|之)|取得|處分|買回|投資|認購.{0,6}(子公司|.*公司債)")
# 發行面的消息（新的選股條件只看這一類）
_ISSUE = re.compile(r"決議.{0,15}(發行|辦理|募集)|擬發行|申報生效|核准|訂定.{0,12}(發行條件|發行價格|轉換價格)|發行條件|掛牌|上櫃買賣|開始買賣|收足|募集完成|發行新股")
_NOT_ISSUE = re.compile(r"轉換普通股|轉換.{0,6}增資基準日|贖回|終止|撤回|撤銷|停止|收回|展延|更正|補充|到期|償還|買回|註銷|解除")

KIND_LABEL = {"cb": ("發行可轉債", "可轉債公告"), "gdr": ("發行海外籌資", "海外籌資公告"),
              "bond": ("發行公司債", "公司債公告"), "cap": ("現金增資", "現金增資公告")}


def classify(subject):
    """回傳 (類別, 是否為發行面消息) 或 None。"""
    s = re.sub(r"\s+", "", subject)
    for kind, rx in _KIND_RULES:
        if rx.search(s):
            if _NOT_SELF.search(s):
                return None
            return kind, bool(_ISSUE.search(s)) and not _NOT_ISSUE.search(s)
    return None


def announcements(d):
    """某日全部上市櫃公司重大訊息中，與籌資有關的項目（公開資訊觀測站 t05st02）。d: date"""
    html = net.post_text(MOPS + "ajax_t05st02", {
        "step": "1", "step00": "0", "firstin": "ture", "off": "1", "TYPEK": "all",
        "year": str(d.year - 1911), "month": f"{d.month:02d}", "day": f"{d.day:02d}"}, timeout=60)
    out, seen = [], set()
    for tds in _rows(html):
        if len(tds) < 5 or not re.match(r"\d+/\d+/\d+$", tds[0]):
            continue
        code, subject = tds[2].strip(), re.sub(r"\s+", "", tds[4])
        if not is_listed_code(code):
            continue
        c = classify(subject)
        if not c:
            continue
        kind, issue = c
        title = KIND_LABEL[kind][0 if issue else 1]
        key = (code, kind, subject)
        if key in seen:
            continue
        seen.add(key)
        out.append({"date": roc_to_iso(tds[0]), "code": code, "kind": kind, "title": title, "detail": subject[:90]})
    return out
