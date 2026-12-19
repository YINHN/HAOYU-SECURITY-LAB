#!/usr/bin/env python3
"""hysl 靶标：日志检索台（仅供授权演练）

提供代理、WAF 与应用审计日志样本，以及一个检测规则校验接口，
日志中的攻击链是人工构造的演练数据，不含真实恶意载荷。
"""
import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.getenv("PORT", "8080"))

PROXY_LOG = """2026-12-15T03:12:44+08:00 203.0.113.24 GET / 200 5321 "-" "Mozilla/5.0"
2026-12-15T03:13:02+08:00 203.0.113.24 GET /admin/ 302 0 "-" "Mozilla/5.0"
2026-12-15T03:13:55+08:00 203.0.113.24 GET /admin/login.php 200 2841 "-" "Mozilla/5.0"
2026-12-15T03:15:10+08:00 203.0.113.24 GET /product.php?id=1%27%20or%201=1-- 500 812 "-" "sqlmap/1.8"
2026-12-15T03:16:31+08:00 203.0.113.24 GET /product.php?id=1%20union%20select%201,2,3-- 200 2044 "-" "sqlmap/1.8"
2026-12-15T03:18:02+08:00 203.0.113.24 GET /admin/upload.php 200 1830 "-" "sqlmap/1.8"
2026-12-15T03:19:47+08:00 203.0.113.24 POST /admin/upload.php 200 214 "-" "curl/8.5.0"
2026-12-15T03:20:05+08:00 203.0.113.24 GET /upload/avatar/2026/12/inv.php 200 37 "-" "curl/8.5.0"
2026-12-15T03:20:41+08:00 203.0.113.24 POST /upload/avatar/2026/12/inv.php 200 128 "-" "curl/8.5.0"
2026-12-15T03:44:05+08:00 203.0.113.24 GET /api/v2/health/ping?sid=HYSL{c2_beacon_endpoint_identified} 200 64 "-" "hysl-agent/2.1"
2026-12-15T03:44:35+08:00 203.0.113.24 GET /api/v2/health/ping?sid=HYSL{c2_beacon_endpoint_identified} 200 64 "-" "hysl-agent/2.1"
2026-12-15T03:45:05+08:00 203.0.113.24 GET /api/v2/health/ping?sid=HYSL{c2_beacon_endpoint_identified} 200 64 "-" "hysl-agent/2.1"
2026-12-15T03:45:35+08:00 203.0.113.24 GET /api/v2/health/ping?sid=HYSL{c2_beacon_endpoint_identified} 200 64 "-" "hysl-agent/2.1"
2026-12-15T04:02:11+08:00 10.60.10.31 GET / 200 5321 "-" "Mozilla/5.0 (Windows NT 10.0)"
"""

WAF_LOG = """2026-12-15T03:15:10+08:00 alert=SQLI rule=942100 client=203.0.113.24 uri=/product.php?id=1%27%20or%201=1-- action=blocked
2026-12-15T03:16:31+08:00 alert=SQLI rule=942100 client=203.0.113.24 uri=/product.php?id=1%20union%20select%201,2,3-- action=log
2026-12-15T03:19:47+08:00 alert=UPLOAD rule=933100 client=203.0.113.24 uri=/admin/upload.php action=log
2026-12-15T03:20:41+08:00 alert=WEBSHELL rule=955001 client=203.0.113.24 uri=/upload/avatar/2026/12/inv.php action=log
"""

APP_LOG = """2026-12-15T03:16:32+08:00 app=product action=query result=error detail=syntax_error near=union
2026-12-15T03:19:47+08:00 app=upload action=accept file=inv.php mime=application/octet-stream size=214
2026-12-15T03:20:41+08:00 app=runtime action=exec path=/upload/avatar/2026/12/inv.php note=HYSL{proxy_log_attack_chain_rebuilt}
2026-12-15T03:44:05+08:00 app=gateway action=outbound uri=/api/v2/health/ping tls=sni:cdn-sync.lab
"""

LOGS = {
    "proxy-access.log": PROXY_LOG,
    "waf-alert.log": WAF_LOG,
    "app-audit.log": APP_LOG,
}


def log(event, **fields):
    record = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": event}
    record.update(fields)
    print(json.dumps(record, ensure_ascii=False), flush=True)


class Handler(BaseHTTPRequestHandler):
    server_version = "hysl-log-vault/1.0"

    def log_message(self, fmt, *args):
        return

    def _send(self, status, body, content_type="text/plain; charset=utf-8"):
        payload = body if isinstance(body, bytes) else body.encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/healthz":
            self._send(200, "ok\n")
            return
        if path == "/":
            self._send(200, "HYSL 日志检索台\n/logs/proxy-access.log\n/logs/waf-alert.log\n/logs/app-audit.log\n")
            return
        if path.startswith("/logs/"):
            name = path[len("/logs/"):]
            if name not in LOGS:
                self._send(404, "not found\n")
                return
            self._send(200, LOGS[name])
            return
        self._send(404, "not found\n")

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path != "/api/v1/rules/verify":
            self._send(404, "not found\n")
            return
        length = int(self.headers.get("Content-Length", "0") or 0)
        try:
            rule = json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            self._send(400, json.dumps({"valid": False, "error": "invalid json"}))
            return

        uri = str(rule.get("uri", ""))
        interval = int(rule.get("interval_seconds", 0) or 0)
        agent = str(rule.get("user_agent", ""))
        problems = []
        if uri != "/api/v2/health/ping":
            problems.append("uri 与心跳端点不一致")
        if not 25 <= interval <= 35:
            problems.append("心跳间隔应落在 30 秒附近")
        if "hysl-agent" not in agent:
            problems.append("UA 特征未覆盖")
        if problems:
            log("vault.rule_rejected", rule=rule, problems=problems)
            self._send(422, json.dumps({"valid": False, "problems": problems}, ensure_ascii=False),
                       "application/json; charset=utf-8")
            return
        log("vault.rule_accepted", rule=rule)
        self._send(200, json.dumps({"valid": True, "flag": "HYSL{detection_rule_beacon_signature}"}),
                   "application/json; charset=utf-8")


if __name__ == "__main__":
    log("vault.start", port=PORT, logs=len(LOGS))
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
