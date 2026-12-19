#!/usr/bin/env python3
"""hysl 靶标：运维管理门户（HTTPS，仅供授权演练）

有意保留的弱点：
- 运维账号使用弱口令且无失败锁定；
- 备份下载接口只校验登录态，不校验备份归属（对象级越权）。
"""
import io
import json
import os
import ssl
import tarfile
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.getenv("PORT", "8443"))
BACKUP_DIR = "/srv/backups"
WEB_USER = "ops"
WEB_PASS = "Ops@2024"

SESSIONS = set()
BACKUPS = {}


def log(event, **fields):
    record = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": event}
    record.update(fields)
    print(json.dumps(record, ensure_ascii=False), flush=True)


def load_backups():
    if not os.path.isdir(BACKUP_DIR):
        return
    for entry in sorted(os.listdir(BACKUP_DIR)):
        path = os.path.join(BACKUP_DIR, entry)
        if not os.path.isdir(path):
            continue
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
            for root, _dirs, files in os.walk(path):
                for name in sorted(files):
                    full = os.path.join(root, name)
                    archive.add(full, arcname=os.path.relpath(full, path))
        BACKUPS[entry] = {
            "name": "%s-backup.tar.gz" % entry,
            "owner": "ops" if entry == "b1" else "platform-%s" % entry,
            "data": buffer.getvalue(),
        }
    log("portal.backups_loaded", count=len(BACKUPS))


def page(title, body):
    return ("<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">"
            "<title>%s</title><style>body{font-family:system-ui,sans-serif;background:#eef1f6;"
            "margin:0}header{background:#0f2f4a;color:#fff;padding:14px 24px}main{max-width:760px;"
            "margin:28px auto;background:#fff;padding:24px;border-radius:8px}table{width:100%%;"
            "border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #e5e7eb;text-align:left}"
            "code{background:#f3f4f6;padding:2px 4px;border-radius:4px}</style></head><body>"
            "<header><strong>运维管理门户</strong></header><main>%s</main></body></html>") % (title, body)


class Handler(BaseHTTPRequestHandler):
    server_version = "hysl-ops-portal/1.0"

    def _session(self):
        cookie = self.headers.get("Cookie", "")
        for part in cookie.split(";"):
            key, _, value = part.strip().partition("=")
            if key == "sid" and value in SESSIONS:
                return value
        return None

    def _send(self, status, body, content_type="text/html; charset=utf-8", headers=None):
        payload = body if isinstance(body, bytes) else body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, fmt, *args):  # 关闭默认日志，统一走结构化输出
        return

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        query = urllib.parse.parse_qs(parsed.query)
        status = 200
        try:
            if parsed.path == "/healthz":
                self._send(200, "ok\n", "text/plain; charset=utf-8")
                return

            if parsed.path == "/":
                self._send(200, page("运维管理门户", """
                    <h2>运维账号登录</h2>
                    <form method="post" action="/login">
                      <p><label>账号 <input name="username" value="ops"></label></p>
                      <p><label>口令 <input name="password" type="password"></label></p>
                      <p><button type="submit">登录</button></p>
                    </form>
                    <p>仅限授权运维人员使用，操作全程留痕。</p>"""))
                return

            if parsed.path == "/dashboard":
                if not self._session():
                    status = 302
                    self._send(302, "", headers={"Location": "/"})
                    return
                rows = "".join(
                    "<tr><td>%s</td><td>%s</td><td><a href=\"/backups/download?id=%s\">下载</a></td></tr>"
                    % (key, item["owner"], key)
                    for key, item in sorted(BACKUPS.items())
                )
                self._send(200, page("备份中心", """
                    <h2>运维备份中心</h2>
                    <table><tr><th>备份编号</th><th>归属</th><th>操作</th></tr>%s</table>""" % rows))
                return

            if parsed.path == "/backups/download":
                if not self._session():
                    status = 401
                    self._send(401, "login required\n", "text/plain; charset=utf-8")
                    return
                backup_id = (query.get("id") or [""])[0]
                item = BACKUPS.get(backup_id)
                if not item:
                    status = 404
                    self._send(404, "backup not found\n", "text/plain; charset=utf-8")
                    return
                # 漏洞点：只校验登录态，未校验备份归属
                self._send(200, item["data"], "application/gzip",
                           {"Content-Disposition": "attachment; filename=%s" % item["name"]})
                return

            status = 404
            self._send(404, "not found\n", "text/plain; charset=utf-8")
        finally:
            log("portal.request", method="GET", path=parsed.path,
                query={key: value[0] for key, value in query.items()}, status=status,
                remote=self.client_address[0], user=self._session() or "-")

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        length = int(self.headers.get("Content-Length", "0") or 0)
        body = self.rfile.read(length).decode("utf-8", "replace")
        form = urllib.parse.parse_qs(body)
        username = (form.get("username") or [""])[0]
        password = (form.get("password") or [""])[0]

        if parsed.path != "/login":
            self._send(404, "not found\n", "text/plain; charset=utf-8")
            return

        if username == WEB_USER and password == WEB_PASS:
            token = os.urandom(16).hex()
            SESSIONS.add(token)
            log("portal.login", result="success", user=username, remote=self.client_address[0])
            self._send(302, "", headers={
                "Location": "/dashboard",
                "Set-Cookie": "sid=%s; Path=/; HttpOnly" % token,
            })
            return

        log("portal.login", result="failure", user=username, remote=self.client_address[0])
        self._send(401, page("登录失败", "<h2>账号或口令错误</h2><p><a href=\"/\">返回</a></p>"))


def main():
    load_backups()
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain("/app/tls/cert.pem", "/app/tls/key.pem")
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    log("portal.start", port=PORT, tls=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
