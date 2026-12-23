"""共用 HTTP 客戶端：每個網站各自限速、失敗重試、被擋時退避。"""
import logging
import threading
import time
from urllib.parse import urlparse

import requests

from .config import THROTTLE

log = logging.getLogger("twstock.http")

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)

session = requests.Session()
session.headers.update({"User-Agent": UA, "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8"})

_last: dict[str, float] = {}
_locks: dict[str, threading.Lock] = {}
_guard = threading.Lock()


class FetchError(RuntimeError):
    pass


def _lock(host):
    with _guard:
        return _locks.setdefault(host, threading.Lock())


def request(method, url, *, params=None, data=None, retries=3, timeout=30, kind="json", headers=None, encoding=None):
    host = urlparse(url).netloc
    interval = THROTTLE.get(host, 1.0)
    err = None
    for attempt in range(retries):
        with _lock(host):
            gap = interval - (time.monotonic() - _last.get(host, 0))
            if gap > 0:
                time.sleep(gap)
            try:
                r = session.request(method, url, params=params, data=data, timeout=timeout, headers=headers)
            except requests.RequestException as e:
                err = e
                r = None
            finally:
                _last[host] = time.monotonic()
        if r is not None:
            if r.status_code in (403, 429, 503):
                err = FetchError(f"{host} 回應 {r.status_code}（可能請求太頻繁被暫時封鎖）")
            elif r.ok:
                try:
                    if kind == "json":
                        return r.json()
                    if kind == "text":
                        if encoding:
                            r.encoding = encoding
                        elif not r.encoding or r.encoding.lower() == "iso-8859-1":
                            r.encoding = "utf-8"
                        return r.text
                    return r.content
                except ValueError as e:  # 被擋時常回傳 HTML
                    err = FetchError(f"{host} 回傳非 JSON 內容：{r.text[:80]!r}")
            else:
                err = FetchError(f"{host} HTTP {r.status_code}")
        backoff = interval * (2 ** attempt) + 2
        log.warning("抓取失敗 (%s/%s) %s：%s，%.0f 秒後重試", attempt + 1, retries, url, err, backoff)
        time.sleep(backoff)
    raise FetchError(str(err))


def get_json(url, params=None, **kw):
    return request("GET", url, params=params, **kw)


def post_json(url, data=None, **kw):
    return request("POST", url, data=data, **kw)


def get_text(url, params=None, **kw):
    return request("GET", url, params=params, kind="text", **kw)


def post_text(url, data=None, **kw):
    return request("POST", url, data=data, kind="text", **kw)
