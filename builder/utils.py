import re
from datetime import date, datetime

from .config import TZ

_TAG = re.compile(r"<[^>]+>")


def strip_tags(s) -> str:
    return _TAG.sub("", str(s or "")).strip()


def num(s):
    """'1,234.50' -> 1234.5；'--'、''、'X0.00' 之類無效值 -> None。"""
    if s is None:
        return None
    if isinstance(s, (int, float)):
        return float(s)
    t = strip_tags(s).replace(",", "").replace(" ", "").replace("+", "")
    if t in ("", "--", "---", "-", "X", "N/A"):
        return None
    try:
        return float(t)
    except ValueError:
        m = re.search(r"-?\d+(\.\d+)?", t)
        return float(m.group()) if m else None


def int_or_none(s):
    v = num(s)
    return None if v is None else int(round(v))


def roc_to_iso(s: str) -> str:
    """'115/12/01' 或 '2026/12/01' -> '2026-12-01'"""
    s = strip_tags(s).replace("＊", "").replace("*", "").strip()
    y, m, d = s.split("/")
    y = int(y)
    if y < 1911:
        y += 1911
    return f"{y:04d}-{int(m):02d}-{int(d):02d}"


def to_date(s) -> date:
    if isinstance(s, date):
        return s
    return datetime.strptime(str(s)[:10].replace("/", "-"), "%Y-%m-%d").date()


def ymd(d) -> str:
    return to_date(d).strftime("%Y%m%d")


def slash(d) -> str:
    return to_date(d).strftime("%Y/%m/%d")


def today() -> date:
    return datetime.now(TZ).date()


def now():
    return datetime.now(TZ)


def is_listed_code(code: str) -> bool:
    """只保留一般股票(4 碼)與 ETF(00 開頭 5~6 碼)，排除權證等。"""
    code = code.strip()
    if re.fullmatch(r"\d{4}", code):
        return True
    return bool(re.fullmatch(r"00\d{2,3}[A-Z]?", code))


def months_back(n: int, ref: date | None = None):
    """回傳 [(year, month), ...]，由舊到新，含當月。"""
    ref = ref or today()
    y, m = ref.year, ref.month
    out = []
    for _ in range(n):
        out.append((y, m))
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    return list(reversed(out))
