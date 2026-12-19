#!/usr/bin/env python3
"""hysl 靶标：图片抓取代理（仅供授权演练）

有意保留的弱点：白名单仅做前缀/域名判断，抓取时跟随 302 跳转且未校验解析后的地址。
"""
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.getenv("PORT", "8080"))
TARGET_KEYS = {"imds", "objstore", "img-proxy"}


def peer(key):
    instance = os.getenv("HYSL_INSTANCE_ID", "")
    if instance:
        return "hysl-%s-%s" % (instance[:8], key)
    return key


def log(event, **fields):
    record = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": event}
    record.update(fields)
    print(json.dumps(record, ensure_ascii=False), flush=True)


def rewrite_host(url):
    parsed = urllib.parse.urlsplit(url)
    host = parsed.hostname or ""
    if host in TARGET_KEYS:
        netloc = peer(host)
        if parsed.port:
            netloc += ":%d" % parsed.port
        parsed = parsed._replace(netloc=netloc)
        return urllib.parse.urlunsplit(parsed)
    return url


def allowlisted(url):
    host = (urllib.parse.urlsplit(url).hostname or "").lower()
    return (host.endswith(".cdn.lab")
            or host in {"img-proxy", peer("img-proxy"), "127.0.0.1", "localhost"})


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def fetch(url, depth=0):
    if depth > 4:
        raise RuntimeError("too many redirects")
    request = urllib.request.Request(rewrite_host(url), headers={
        "User-Agent": "hysl-img-proxy/1.0",
        "X-Hysl-Hop": "proxy",
    })
    try:
        with OPENER.open(request, timeout=5) as response:
            return response.status, dict(response.headers), response.read(262144)
    except urllib.error.HTTPError as exc:
        if exc.code in (301, 302, 303, 307, 308):
            location = exc.headers.get("Location", "")
            log("proxy.redirect", source=url, location=location)
            if not location:
                raise
            target = urllib.parse.urljoin(url, location)
            # 漏洞点：跳转后未重新做白名单校验
            return fetch(target, depth + 1)
        return exc.code, dict(exc.headers or {}), exc.read(65536)


class Handler(BaseHTTPRequestHandler):
    server_version = "hysl-img-proxy/1.0"

    def log_message(self, fmt, *args):
        return

    def _send(self, status, body, content_type="text/plain; charset=utf-8", headers=None):
        payload = body if isinstance(body, bytes) else body.encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        query = urllib.parse.parse_qs(parsed.query)

        if parsed.path == "/healthz":
            self._send(200, "ok\n")
            return
        if parsed.path == "/":
            self._send(200, "HYSL image proxy\nGET /fetch?url=<https://name.cdn.lab/...>\n")
            return
        if parsed.path == "/redirect":
            target = (query.get("to") or [""])[0]
            if not target:
                self._send(400, "missing to\n")
                return
            log("proxy.redirect_endpoint", target=target)
            self._send(302, "", headers={"Location": target})
            return
        if parsed.path == "/fetch":
            url = (query.get("url") or [""])[0]
            if not url:
                self._send(400, "missing url\n")
                return
            if not allowlisted(url):
                log("proxy.rejected", url=url)
                self._send(403, "target host is not in the image allowlist\n")
                return
            log("proxy.fetch", url=url)
            try:
                status, headers, body = fetch(url)
            except Exception as exc:  # noqa: BLE001 - 演练靶标统一降级为 502
                log("proxy.error", url=url, error=str(exc))
                self._send(502, "fetch failed: %s\n" % exc)
                return
            self._send(status, body, headers.get("Content-Type", "application/octet-stream"))
            return
        self._send(404, "not found\n")


if __name__ == "__main__":
    log("proxy.start", port=PORT)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
