#!/usr/bin/env python3
"""hysl 靶标：内网元数据服务（无害模拟，仅供授权演练）

仅返回演练假凭据与标识，不连接任何真实云厂商接口。
为模拟 IMDSv2 的链路保护，要求请求携带代理跳数头。
"""
import json
import os
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.getenv("PORT", "80"))
PRESIGNED = "/exports/finance-2026Q4/bundle.txt?sig=hysl-presign-8c1d2e"


def log(event, **fields):
    record = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": event}
    record.update(fields)
    print(json.dumps(record, ensure_ascii=False), flush=True)


class Handler(BaseHTTPRequestHandler):
    server_version = "hysl-imds/1.0"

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
        path = urllib.parse.urlsplit(self.path).path
        if path == "/healthz":
            self._send(200, "ok")
            return
        if self.headers.get("X-Hysl-Hop") != "proxy":
            log("imds.denied", path=path, remote=self.client_address[0])
            self._send(403, "metadata service accepts proxied requests only\n")
            return
        if path in ("/", "/latest/meta-data/"):
            self._send(200,
                       "instance-id: i-hysl-lab-0f21\n"
                       "instance-type: lab.small\n"
                       "placement/region: hysl-lab\n"
                       "tags: role=report-worker,trace=HYSL{ssrf_internal_metadata_reachable}\n")
            log("imds.read", path=path, object="meta-data")
            return
        if path == "/latest/meta-data/iam/security-credentials/":
            self._send(200, "ops-role\n")
            log("imds.read", path=path, object="role-list")
            return
        if path == "/latest/meta-data/iam/security-credentials/ops-role":
            payload = {
                "Code": "Success",
                "RoleName": "ops-role",
                "AccessKeyId": "ASIALAB0F21EXAMPLE",
                "SecretAccessKey": "lab-secret-not-real",
                "Token": "HYSL{imds_temporary_credential}",
                "Expiration": "2026-12-19T23:59:59Z",
                "presigned_object": PRESIGNED,
            }
            log("imds.read", path=path, object="credential")
            self._send(200, json.dumps(payload, ensure_ascii=False, indent=2), "application/json; charset=utf-8")
            return
        self._send(404, "not found")


if __name__ == "__main__":
    log("imds.start", port=PORT)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
