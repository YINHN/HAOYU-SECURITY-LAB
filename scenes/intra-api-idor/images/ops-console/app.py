#!/usr/bin/env python3
"""hysl 靶标：运维管理控制台（仅供授权演练）

按 API Key 提供只读凭据仓库查询，凭据均为演练假数据。
"""
import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.getenv("PORT", "8080"))
API_KEY = "ops-key-7f3a9c2e"

VAULT = [
    {"name": "ci-deploy", "scope": "ci/cd", "secret": "lab-ci-deploy-token"},
    {"name": "monitor-readonly", "scope": "monitoring", "secret": "lab-monitor-readonly"},
    {"name": "vault-root", "scope": "credential-vault", "secret": "HYSL{internal_credential_vault}"},
]


def log(event, **fields):
    record = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": event}
    record.update(fields)
    print(json.dumps(record, ensure_ascii=False), flush=True)


class Handler(BaseHTTPRequestHandler):
    server_version = "hysl-ops-console/1.0"

    def log_message(self, fmt, *args):
        return

    def _send(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        key = self.headers.get("X-Ops-Key", "")
        if path == "/healthz":
            self._send(200, {"status": "ok"})
            return
        if key != API_KEY:
            self._send(401, {"error": "invalid ops key"})
            log("console.request", path=path, status=401, key="invalid")
            return
        if path == "/api/v1/whoami":
            self._send(200, {"role": "ops-console", "scope": ["vault:read"],
                             "flag": "HYSL{ops_console_api_key}"})
        elif path == "/api/v1/vault/export":
            self._send(200, {"entries": VAULT})
        else:
            self._send(404, {"error": "not found"})
        log("console.request", path=path, status=200 if path.startswith("/api/v1/") else 404, key="valid")


if __name__ == "__main__":
    log("console.start", port=PORT)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
