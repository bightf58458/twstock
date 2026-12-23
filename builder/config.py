"""產生器設定（可用環境變數覆寫）。"""
import os
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.getenv("TWSTOCK_DATA", ROOT / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "twstock.db"
SITE_DIR = ROOT / "site"

TZ = ZoneInfo("Asia/Taipei")

# 各網站請求間隔（秒）。證交所請求太頻繁會暫時封鎖 IP，不建議低於 3 秒。
THROTTLE = {
    "www.twse.com.tw": float(os.getenv("THROTTLE_TWSE", 3.0)),
    "www.tpex.org.tw": float(os.getenv("THROTTLE_TPEX", 2.0)),
    "www.tdcc.com.tw": float(os.getenv("THROTTLE_TDCC", 1.5)),
    "opendata.tdcc.com.tw": 1.0,
    "mopsov.twse.com.tw": 4.0,
    "isin.twse.com.tw": 2.0,
    "ic.tpex.org.tw": 2.0,
}

# 資料庫保留的交易日數（約兩年），避免資料庫無限長大
KEEP_DAYS = int(os.getenv("KEEP_DAYS", 520))
# 匯出到網站的每檔股票交易日數
EXPORT_DAYS = int(os.getenv("EXPORT_DAYS", 500))
# 每次執行最多花幾秒補抓個股集保歷史（逐步補齊，避免單次跑太久）
TDCC_BACKFILL_SECONDS = int(os.getenv("TDCC_BACKFILL_SECONDS", 900))
TDCC_WEEKS = int(os.getenv("TDCC_WEEKS", 26))
# 月營收回補月數
REVENUE_MONTHS = int(os.getenv("REVENUE_MONTHS", 25))

# 除權息歷史（資產頁自動登記股利）：從哪一年開始補，以及每次最多查幾筆「權／權息」明細
DIV_FROM_YEAR = int(os.getenv("DIV_FROM_YEAR", 2018))
DIV_DETAIL_PER_RUN = int(os.getenv("DIV_DETAIL_PER_RUN", 120))

# 財報（綜合損益表）從哪一年開始補
FIN_FROM_YEAR = int(os.getenv("FIN_FROM_YEAR", 2019))
