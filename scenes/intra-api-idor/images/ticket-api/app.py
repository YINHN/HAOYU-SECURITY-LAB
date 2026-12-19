#!/usr/bin/env python3
"""hysl 靶标：内部工单 API（仅供授权演练）

有意保留的弱点：附件下载只校验登录态，未做对象级授权（IDOR）。
"""
import json
import os
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.getenv("PORT", "8080"))
DATA_DIR = "/app/data/attachments"
TOKENS = {"emp-token-1001": {"id": 1001, "name": "李青"}}

TICKETS = {
    1001: {"title": "差旅报销流程咨询", "owner": 1001, "attachments": [1]},
    1024: {"title": "运维交接与账号回收", "owner": 1042, "attachments": [7]},
    1027: {"title": "Q4 资产盘点", "owner": 1031, "attachments": [9]},
}


def log(event, **fields):
    record = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": event}
    record.update(fields)
    print(json.dumps(record, ensure_ascii=False), flush=True)


def attachment_path(ticket_id, attachment_id):
    return os.path.join(DATA_DIR, "ticket-%d-a%d.txt" % (ticket_id, attachment_id))


class Handler(BaseHTTPRequestHandler):
    server_version = "hysl-ticket-api/1.0"

    def log_message(self, fmt, *args):
        return

    def _json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _user(self):
        header = self.headers.get("Authorization", "")
        if header.startswith("Bearer "):
            return TOKENS.get(header[7:].strip())
        return None

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        parts = [part for part in parsed.path.split("/") if part]
        user = self._user()

        if parsed.path == "/healthz":
            self._json(200, {"status": "ok"})
            return
        if not user:
            self._json(401, {"error": "missing or invalid token"})
            log("ticket.request", path=parsed.path, status=401, user="-")
            return
        if parsed.path == "/api/v1/tickets":
            items = [{"id": tid, "title": item["title"], "attachments": item["attachments"]}
                     for tid, item in TICKETS.items() if item["owner"] == user["id"]]
            self._json(200, {"tickets": items})
            return
        if len(parts) == 6 and parts[:3] == ["api", "v1", "tickets"] and parts[4] == "attachments":
            ticket_id = int(parts[3]) if parts[3].isdigit() else 0
            attachment_id = int(parts[5]) if parts[5].isdigit() else 0
            path = attachment_path(ticket_id, attachment_id)
            # 漏洞点：未校验 ticket_id 是否属于当前用户
            if not os.path.exists(path):
                self._json(404, {"error": "attachment not found"})
                log("ticket.attachment", ticket=ticket_id, attachment=attachment_id, status=404, user=user["id"])
                return
            with open(path, "rb") as handle:
                content = handle.read()
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Disposition", "attachment; filename=ticket-%d-a%d.txt" % (ticket_id, attachment_id))
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)
            log("ticket.attachment", ticket=ticket_id, attachment=attachment_id, status=200,
                user=user["id"], owner=TICKETS.get(ticket_id, {}).get("owner"))
            return
        self._json(404, {"error": "not found"})


if __name__ == "__main__":
    log("ticket.start", port=PORT)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
