#!/usr/bin/env python3
"""hysl 靶标：内网 DNS 解析器（仅供授权演练）

支持 UDP/TCP 53，按 /etc/hysl/blocklist.txt 对域名后缀返回 NXDOMAIN，
其余 A 查询统一解析到演练受害主机地址，便于验证封堵效果。
"""
import json
import os
import socket
import socketserver
import struct
import threading
import time

BLOCKLIST = "/etc/hysl/blocklist.txt"
VICTIM_IP = "10.60.10.37"


def log(event, **fields):
    record = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": event}
    record.update(fields)
    print(json.dumps(record, ensure_ascii=False), flush=True)


def blocked_suffixes():
    try:
        with open(BLOCKLIST, "r", encoding="utf-8") as handle:
            return [line.strip().lower() for line in handle
                    if line.strip() and not line.strip().startswith("#")]
    except OSError:
        return []


def parse_question(data):
    if len(data) < 12:
        return None, None, 12
    offset = 12
    labels = []
    while offset < len(data):
        length = data[offset]
        if length == 0:
            offset += 1
            break
        labels.append(data[offset + 1:offset + 1 + length].decode("utf-8", "replace"))
        offset += 1 + length
    if len(data) < offset + 4:
        return None, None, offset
    qtype = struct.unpack("!H", data[offset:offset + 2])[0]
    return ".".join(labels), qtype, offset + 4


def build_response(data, rcode):
    txid, flags, questions = struct.unpack("!HHH", data[:6])
    name, qtype, end = parse_question(data)
    question = data[12:end]
    response_flags = 0x8180 | rcode
    header = struct.pack("!HHHHHH", txid, response_flags, questions, 0 if rcode else 1, 0, 0)
    if rcode:
        return header + question
    answer = b"\xc0\x0c" + struct.pack("!HHIH", 1, 1, 60, 4) + socket.inet_aton(VICTIM_IP)
    return header + question + answer


def answer(data, transport):
    name, qtype, _ = parse_question(data)
    suffixes = blocked_suffixes()
    is_blocked = bool(name) and any(name.lower().endswith(suffix) for suffix in suffixes)
    log("dns.query", name=name or "-", qtype=qtype, blocked=is_blocked, transport=transport)
    if is_blocked:
        return build_response(data, 3)
    if qtype == 1 and name:
        return build_response(data, 0)
    return build_response(data, 0)


class UDPHandler(socketserver.BaseRequestHandler):
    def handle(self):
        data, sock = self.request
        try:
            sock.sendto(answer(data, "udp"), self.client_address)
        except Exception as exc:  # noqa: BLE001 - 演练靶标记录后丢弃
            log("dns.error", error=str(exc))


class TCPHandler(socketserver.BaseRequestHandler):
    def handle(self):
        data = self.request.recv(1024)
        if len(data) < 2:
            return
        size = struct.unpack("!H", data[:2])[0]
        payload = data[2:2 + size]
        try:
            response = answer(payload, "tcp")
            self.request.sendall(struct.pack("!H", len(response)) + response)
        except Exception as exc:  # noqa: BLE001
            log("dns.error", error=str(exc))


class UDPServer(socketserver.ThreadingUDPServer):
    allow_reuse_address = True
    daemon_threads = True


class TCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    udp = UDPServer(("0.0.0.0", 53), UDPHandler)
    tcp = TCPServer(("0.0.0.0", 53), TCPHandler)
    threading.Thread(target=tcp.serve_forever, daemon=True).start()
    log("resolver.start", port=53, victim=VICTIM_IP)
    udp.serve_forever()
