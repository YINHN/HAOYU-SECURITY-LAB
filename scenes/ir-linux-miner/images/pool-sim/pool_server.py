#!/usr/bin/env python3
"""hysl 靶标：矿池模拟服务（无害，仅供授权演练）

只接收 JSON 心跳并原样记录，不涉及任何真实矿池协议。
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
        while True:
            line = self.rfile.readline()
            if not line:
                return
            text = line.decode("utf-8", "replace").strip()
            if not text:
                continue
            try:
                payload = json.loads(text)
            except json.JSONDecodeError:
                payload = {"raw": text[:120]}
            log("pool.heartbeat", remote=self.client_address[0], payload=payload)
            self.wfile.write(b'{"status":"accepted","mode":"laboratory-simulation"}\n')
            self.wfile.flush()


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    log("pool.start", port=3333)
    with Server(("0.0.0.0", 3333), Handler) as server:
        server.serve_forever()
