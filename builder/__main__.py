"""命令列：

python -m builder update --days 5        抓最近 5 個交易日（每日排程用）
python -m builder update --days 250      第一次：回補約一年
python -m builder update --days 2 --quick 盤後第一段（15:50）：只抓行情、法人等每日資料
python -m builder export --out site      匯出網站 JSON 到 site/data
python -m builder all --days 5 --out site
python -m builder us --days 5 --out out   美股（在私人儲存庫的 workflow 執行，需要 MASSIVE_API_KEY）
"""
import argparse
import logging
import sys
from pathlib import Path

from . import db, export, update
from .config import SITE_DIR, TDCC_BACKFILL_SECONDS


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    p = argparse.ArgumentParser(prog="builder")
    p.add_argument("cmd", choices=["update", "export", "all", "us", "us-export"])
    p.add_argument("--days", type=int, default=5)
    p.add_argument("--tdcc-seconds", type=int, default=TDCC_BACKFILL_SECONDS)
    p.add_argument("--out", type=Path, default=SITE_DIR)
    p.add_argument("--quick", action="store_true", help="快速模式：只抓當天行情與法人等每日資料，略過月營收、財報、集保等")
    p.add_argument("--max-minutes", type=int, default=None, help="抓資料最多花幾分鐘，時間到就停，下次接續")
    a = p.parse_args()

    if a.cmd in ("us", "us-export"):
        from . import us
        try:
            if a.cmd == "us":
                us.run(a.days, a.max_minutes)
            us.export(a.out)
        finally:
            us.close()
        return

    errs = []
    if a.cmd in ("update", "all"):
        errs = update.run(a.days, a.tdcc_seconds, a.max_minutes, quick=a.quick)
    if a.cmd in ("export", "all"):
        export.export(a.out)
    db.close()
    if errs:
        print(f"\n共有 {len(errs)} 個來源抓取失敗（下次執行會自動重試）：")
        for e in errs[:30]:
            print(" -", e)
    # 只要有資料就不讓排程失敗；完全沒抓到資料才回傳錯誤
    if a.cmd != "export" and not db.one("SELECT 1 FROM daily LIMIT 1"):
        sys.exit("資料庫沒有任何行情資料，請檢查上方錯誤訊息（可能是來源網站封鎖了 GitHub 的連線）")


if __name__ == "__main__":
    main()
