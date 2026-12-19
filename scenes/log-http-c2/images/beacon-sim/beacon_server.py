#!/usr/bin/env python3
"""hysl 靶标：C2 心跳模拟服务（无害，仅供授权演练）

只响应固定心跳路径并返回静态确认，不执行指令、不回传任何数据。
"""
import json
import socketserver
import time


def log(event, **fields):
    record = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": event}
    record.update(fields)
    print(json.dumps(record, ensure_ascii=False), flush=True)


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        request_line = self.rfile.readline().decode("utf-8", "replace").strip()
        if not request_line:
            return
        while True:
            line = self.rfile.readline()
            if line in (b"\r\n", b"\n", b""):
                break
        parts = request_line.split(" ")
        path = parts[1] if len(parts) > 1 else "/"
        log("beacon.request", remote=self.client_address[0], request=request_line)
        if path.startswith("/api/v2/health/ping"):
            body = json.dumps({"status": "ok", "mode": "laboratory-simulation"}).encode()
            self.wfile.write(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
                             b"Content-Length: " + str(len(body)).encode() + b"\r\nConnection: close\r\n\r\n" + body)
        else:
            body = b"not found\n"
            self.wfile.write(b"HTTP/1.1 404 Not Found\r\nContent-Length: " + str(len(body)).encode()
                             + b"\r\nConnection: close\r\n\r\n" + body)


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    log("beacon.start", port=8443)
    with Server(("0.0.0.0", 8443), Handler) as server:
        server.serve_forever()
