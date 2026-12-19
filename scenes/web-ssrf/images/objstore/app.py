#!/usr/bin/env python3
"""hysl 靶标：内部对象存储（仅供授权演练）

仅提供演练导出包，校验预签名参数，不实现任何写操作。
"""
import os
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.getenv("PORT", "9000"))
SIGNATURE = "hysl-presign-8c1d2e"

BUNDLE = """finance-2026Q4 导出说明
- 导出批次：2026Q4 结算明细
- 行数：184223
- 校验：sha256:9c1f4b7a2e5d8c30
- 关卡标识：HYSL{object_store_export_bundle}
"""


def log(event, **fields):
    record = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": event}
    record.update(fields)
    print(json.dumps(record, ensure_ascii=False), flush=True)


class Handler(BaseHTTPRequestHandler):
    server_version = "hysl-objstore/1.0"

    def log_message(self, fmt, *args):
        return

    def _send(self, status, body, content_type="text/plain; charset=utf-8"):
        payload = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        query = urllib.parse.parse_qs(parsed.query)
        if parsed.path == "/healthz":
            self._send(200, "ok")
            return
        signature = (query.get("sig") or [""])[0]
        if signature != SIGNATURE:
            log("objstore.denied", path=parsed.path, signature=bool(signature))
            self._send(403, "signature required\n")
            return
        if parsed.path == "/exports/finance-2026Q4/bundle.txt":
            log("objstore.read", object="finance-2026Q4/bundle.txt")
            self._send(200, BUNDLE)
            return
        if parsed.path == "/exports/":
            self._send(200, "finance-2026Q4/bundle.txt\n")
            return
        self._send(404, "not found")


if __name__ == "__main__":
    log("objstore.start", port=PORT)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
