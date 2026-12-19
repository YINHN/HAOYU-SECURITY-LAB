#!/usr/bin/env python3
"""hysl 靶标：内网缓存服务（Redis 协议子集，仅供授权演练）

安全边界（务必阅读）：
- 故意不启用认证，用于复现「未授权访问」，不包含任何对外攻击能力；
- 仅实现内存键值与文本快照，不加载模块、不执行脚本、不影响容器外资源；
- SAVE 只把键值写成纯文本快照，FLUSHALL/SHUTDOWN 一律拒绝。
"""
import json
import os
import socketserver
import sys
import threading
import time
import urllib.parse

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 6379

GOAL_KEY = "hysl:goal:redis-write"
SSH_KEY = "hysl:ssh:authorized_keys"
FLAG_WRITE = "HYSL{redis_unauth_authorized_keys}"
CONSOLE_KEY = "ops-console-7f3a9c"
CONSOLE_TOKEN = "HYSL{cache_console_admin_token}"

STORE = {}
CONFIG = {"dir": "/data", "dbfilename": "dump.rdb"}
LOCK = threading.Lock()

INFO_TEXT = (
    "# Server\r\n"
    "redis_version:7.2.11\r\n"
    "redis_mode:standalone\r\n"
    "os:Linux\r\n"
    "arch_bits:64\r\n"
    "multiplexing_api:epoll\r\n"
    "process_id:1\r\n"
    "run_id:9f2c4a1e5b7d4c0e8a63d21f4b9c7e10\r\n"
    "tcp_port:6379\r\n"
    "uptime_in_seconds:86400\r\n"
    "# Clients\r\n"
    "connected_clients:1\r\n"
    "# Memory\r\n"
    "used_memory_human:2.31M\r\n"
    "# Persistence\r\n"
    "loading:0\r\n"
    "rdb_changes_since_last_save:0\r\n"
    "# Keyspace\r\n"
    "db0:keys=4,expires=0,avg_ttl=0\r\n"
)


def log(event, **fields):
    record = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": event}
    record.update(fields)
    print(json.dumps(record, ensure_ascii=False), flush=True)


def simple(text):
    return ("+%s\r\n" % text).encode()


def failure(text):
    return ("-ERR %s\r\n" % text).encode()


def bulk(value):
    if value is None:
        return b"$-1\r\n"
    data = value.encode()
    return b"$%d\r\n%s\r\n" % (len(data), data)


def array(items):
    out = b"*%d\r\n" % len(items)
    for item in items:
        out += bulk(item)
    return out


def execute(parts):
    cmd = parts[0].upper()
    args = parts[1:]

    if cmd == "PING":
        return simple("PONG")
    if cmd == "INFO":
        return bulk(INFO_TEXT)
    if cmd == "COMMAND":
        return array([])
    if cmd == "CLIENT":
        return simple("OK")
    if cmd == "AUTH":
        return failure("AUTH <password> called without any password configured for the default user")
    if cmd == "FLUSHALL" or cmd == "FLUSHDB":
        # 演练禁用破坏性命令，避免影响同实例其他靶标
        log("cache.command_rejected", command=cmd)
        return failure("destructive command disabled in this laboratory target")
    if cmd == "SHUTDOWN":
        log("cache.command_rejected", command=cmd)
        return failure("SHUTDOWN disabled in this laboratory target")
    if cmd == "CONFIG":
        if not args:
            return failure("wrong number of arguments for 'config' command")
        sub = args[0].upper()
        if sub == "GET" and len(args) == 2:
            name = args[1].lower()
            return array([name, CONFIG.get(name, "")])
        if sub == "SET" and len(args) == 3:
            name, value = args[1].lower(), args[2]
            CONFIG[name] = value
            log("cache.config_set", parameter=name, value=value)
            return simple("OK")
        return failure("unsupported CONFIG subcommand")
    if cmd == "SET" and len(args) >= 2:
        key, value = args[0], args[1]
        with LOCK:
            STORE[key] = value
        log("cache.set", key=key, value_bytes=len(value))
        if key == SSH_KEY and "ssh-" in value:
            with LOCK:
                STORE[GOAL_KEY] = FLAG_WRITE
            log("cache.goal_unlocked", goal="redis-write")
        return simple("OK")
    if cmd == "GET" and len(args) == 1:
        value = STORE.get(args[0])
        log("cache.get", key=args[0], hit=value is not None)
        return bulk(value)
    if cmd == "DEL" and len(args) >= 1:
        removed = 0
        with LOCK:
            for key in args:
                if STORE.pop(key, None) is not None:
                    removed += 1
        return (":%d\r\n" % removed).encode()
    if cmd == "KEYS":
        with LOCK:
            return array(sorted(STORE.keys()))
    if cmd == "SAVE":
        path = os.path.join(CONFIG.get("dir", "/data"), CONFIG.get("dbfilename", "dump.rdb"))
        try:
            os.makedirs(os.path.dirname(path) or "/data", exist_ok=True)
            with open(path, "w", encoding="utf-8") as handle:
                for key, value in list(STORE.items()):
                    handle.write("%s\t%s\n" % (key, value))
            log("cache.save", path=path, keys=len(STORE))
            return simple("OK")
        except OSError as exc:
            return failure("save failed: %s" % exc)
    return failure("unknown command '%s'" % cmd)


def handle_http(sock, reader, request_line):
    try:
        method, target, _ = request_line.decode("utf-8", "replace").split(" ", 2)
    except ValueError:
        sock.sendall(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n")
        return
    while True:
        header = reader.readline()
        if header in (b"\r\n", b"\n", b""):
            break
    parsed = urllib.parse.urlparse(target)
    query = urllib.parse.parse_qs(parsed.query)
    log("cache.http", method=method, path=parsed.path,
        query={key: value[0] for key, value in query.items()})

    status, reason, body = 404, "Not Found", "not found\n"
    if parsed.path == "/healthz":
        status, reason, body = 200, "OK", "ok\n"
    elif parsed.path == "/key-sync":
        key = STORE.get(SSH_KEY)
        if key:
            status, reason, body = 200, "OK", key.strip() + "\n"
        else:
            status, reason, body = 404, "Not Found", "no key provisioned\n"
    elif parsed.path == "/console":
        if query.get("key", [""])[0] == CONSOLE_KEY:
            status, reason = 200, "OK"
            body = json.dumps({"service": "cache-console", "admin_token": CONSOLE_TOKEN}) + "\n"
        else:
            status, reason, body = 401, "Unauthorized", "invalid console key\n"
    elif parsed.path == "/":
        status, reason = 200, "OK"
        body = ("HYSL cache node\n"
                "Redis protocol subset (default port 6379)\n"
                "HTTP helper: /healthz /key-sync /console\n")

    payload = body.encode()
    head = ("HTTP/1.1 %d %s\r\n"
            "Content-Type: text/plain; charset=utf-8\r\n"
            "Content-Length: %d\r\n"
            "Connection: close\r\n\r\n") % (status, reason, len(payload))
    sock.sendall(head.encode() + payload)


def handle_connection(sock):
    reader = sock.makefile("rb")
    line = reader.readline()
    if not line:
        return
    verb = line.split(b" ", 1)[0]
    if verb in (b"GET", b"POST", b"HEAD", b"PUT", b"DELETE", b"OPTIONS"):
        handle_http(sock, reader, line)
        return

    parts = []
    if line[:1] == b"*":
        count = int(line[1:].strip() or 0)
        for _ in range(count):
            header = reader.readline()
            if header[:1] != b"$":
                break
            length = int(header[1:].strip() or 0)
            data = reader.read(length)
            reader.read(2)
            parts.append(data.decode("utf-8", "replace"))
    else:
        parts = line.decode("utf-8", "replace").strip().split()

    if parts:
        try:
            sock.sendall(execute(parts))
        except OSError as exc:
            log("cache.connection_error", error=str(exc))


class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        try:
            handle_connection(self.request)
        finally:
            try:
                self.request.close()
            except OSError:
                pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    log("cache.start", port=PORT, auth="disabled")
    with Server(("0.0.0.0", PORT), Handler) as server:
        server.serve_forever()
