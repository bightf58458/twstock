"""櫃買中心「產業價值鏈資訊平台」（ic.tpex.org.tw）：科技產業的細分族群，一檔股票可有多個標籤。

每個產業鏈頁面列出上、中、下游各環節（有些環節再細分子類）以及所屬上市櫃公司。
"""
import re

from bs4 import BeautifulSoup

from .. import net
from ..utils import is_listed_code

URL = "https://ic.tpex.org.tw/introduce.php"

# 科技相關產業鏈：代碼 → 族群主標籤
CHAINS = {
    "D000": "半導體", "I000": "通信網路", "J000": "被動元件", "K000": "連接器", "F000": "電腦週邊",
    "G000": "平面顯示器", "H000": "觸控面板", "L000": "PCB", "R000": "軟體服務", "R300": "電子商務",
    "5100": "區塊鏈", "5200": "金融科技", "5300": "AI", "5400": "雲端運算", "5500": "資安",
    "5600": "大數據", "5700": "AR/VR", "5800": "運動科技", "4100": "太空衛星", "6000": "自動化",
    # 非科技產業鏈（讓傳產股也有族群可歸）
    "C100": "製藥", "C200": "醫療器材", "C300": "食品生技", "C400": "再生醫療", "3000": "汽車",
    "B000": "休閒娛樂", "1000": "水泥", "M000": "食品", "N000": "石化塑膠", "O000": "紡織",
    "P000": "電機機械", "2000": "造紙", "Q000": "鋼鐵", "S000": "建材營造", "T000": "航運交通",
    "U000": "金融", "V000": "貿易百貨", "W000": "油電燃氣", "Y000": "文化創意",
}

# 各產業鏈都會出現、單看名稱看不出族群的環節：不另外標，只保留主標籤
GENERIC = {"主/被動元件", "其他零組件", "線材", "塑膠/金屬機殼", "印刷電路板", "化學品", "基板", "IC模組",
           "IC通路", "微處理器", "網路IC", "零組件", "其他", "系統整合", "通路"}

# 常用族群別名（把不同產業鏈裡的同類環節合併成一個好找的標籤）
ALIAS = {
    "記憶體IC": "記憶體", "DRAM製造": "記憶體", "記憶體控制IC": "記憶體", "記憶體": "記憶體",
    "光通訊IC": "光通訊", "光通訊設備": "光通訊",
    "晶圓製造": "晶圓代工", "IC封裝測試": "封測", "IP設計/IC設計代工服務": "IP/ASIC",
    "網路設備": "網通", "網路通訊IC": "網通", "無線通訊設備": "無線通訊", "電信服務業": "電信",
}


def _clean(s):
    s = re.sub(r"[►\s]+", " ", s or "")
    s = re.sub(r"\(\d+家\)", "", s)
    s = re.sub(r"\(如.*?\)", "", s)  # 「光通訊設備(如光纖電纜…)」→「光通訊設備」
    return s.strip()


def chain_tags(ic, main):
    """回傳 {股票代號: set(標籤)}。"""
    html = net.get_text(URL, {"ic": ic}, timeout=60)
    soup = BeautifulSoup(html, "html.parser")
    out = {}
    for seg in soup.select("[id^=companyList_]"):
        sid = seg["id"].split("_", 1)[1]
        link = soup.find(id=f"ic_link_{sid}")
        seg_name = _clean(link.get_text() if link else "")
        subs = [e for e in seg.select("[id^=sc_company_]") if not e["id"].startswith("sc_company_count")]
        groups = []
        for e in subs:
            sl = soup.find(id="sc_link_" + e["id"].split("_")[2])
            groups.append((_clean(sl.get_text()) if sl else seg_name, e))
        if not groups:
            groups = [(seg_name, seg)]
        for name, el in groups:
            tags = {main}
            if name and name not in GENERIC:
                tags.add(name)
            if seg_name == "IC設計":
                tags.add("IC設計")
            if seg_name.startswith("生產製程及檢測設備") and main == "半導體":
                tags.add("半導體設備")
            if name in ALIAS:
                tags.add(ALIAS[name])
            for a in el.select('a[href^="company_basic.php?stk_code="]'):
                code = a["href"].split("=", 1)[1].strip()
                if is_listed_code(code):
                    out.setdefault(code, set()).update(tags)
    return out


def all_tags():
    tags = {}
    for ic, main in CHAINS.items():
        for code, t in chain_tags(ic, main).items():
            tags.setdefault(code, set()).update(t)
    return tags
