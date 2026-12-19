#!/usr/bin/env python3
"""hysl 靶标：流量与日志取证台（仅供授权演练）

启动时生成一份确定性的 DNS 隧道取证材料（查询日志 + pcap），
其中载荷是演练标识文本，不含任何真实恶意样本。
"""
import base64
import json
import os
import struct
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.getenv("PORT", "8080"))
EVIDENCE_DIR = "/srv/evidence"
TUNNEL_DOMAIN = "t.hysl-exfil.lab"
VICTIM = "10.60.10.37"

PAYLOAD = """channel=t.hysl-exfil.lab
victim_host=10.60.10.37
victim_name=build-runner-02
archive=finance-ledger-2026Q4.xlsx
exfil_start=2026-12-14T02:11:03+08:00
tag=HYSL{dns_tunnel_victim_host}
tail=HYSL{dns_tunnel_exfil_file_digest}
"""

BENIGN = [
    ("www.portal.lab", "A"),
    ("mail.portal.lab", "A"),
    ("update.portal.lab", "A"),
]


def log(event, **fields):
    record = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": event}
    record.update(fields)
    print(json.dumps(record, ensure_ascii=False), flush=True)


def chunks(payload, size=40):
    encoded = base64.b32encode(payload.encode()).decode().lower().rstrip("=")
    return [encoded[index:index + size] for index in range(0, len(encoded), size)]


def ip_checksum(header):
    if len(header) % 2:
        header += b"\x00"
    total = sum(struct.unpack("!%dH" % (len(header) // 2), header))
    total = (total >> 16) + (total & 0xFFFF)
    total += total >> 16
    return (~total) & 0xFFFF


def dns_query(name, qtype, txid):
    labels = b"".join(bytes([len(part)]) + part.encode() for part in name.split(".")) + b"\x00"
    return struct.pack("!HHHHHH", txid, 0x0100, 1, 0, 0, 0) + labels + struct.pack("!HH", qtype, 1)


def build_pcap(entries):
    header = struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1)
    body = b""
    for index, (stamp, client, name, qtype) in enumerate(entries):
        dns = dns_query(name, qtype, index)
        udp = struct.pack("!HHHH", 53000 + index, 53, 8 + len(dns), 0) + dns
        source = bytes(int(part) for part in client.split("."))
        target = bytes([10, 60, 10, 2])
        ip = struct.pack("!BBHHHBBH4s4s", 0x45, 0, 20 + len(udp), index + 1, 0, 64, 17, 0, source, target)
        ip = ip[:10] + struct.pack("!H", ip_checksum(ip)) + ip[12:]
        ethernet = b"\x02\x42\xac\x11\x00\x02" + b"\x02\x42\xac\x11\x00\x01" + b"\x08\x00"
        packet = ethernet + ip + udp
        body += struct.pack("<IIII", int(stamp), 0, len(packet), len(packet)) + packet
    return header + body


def stamp_text(stamp):
    return time.strftime("%Y-%m-%dT%H:%M:%S+08:00", time.gmtime(stamp + 8 * 3600))


def generate_evidence():
    os.makedirs(EVIDENCE_DIR, exist_ok=True)
    start = 1797185463  # 2026-12-14T02:11:03+08:00
    lines = []
    entries = []

    for index, (name, qtype) in enumerate(BENIGN):
        stamp = start - 60 + index * 7
        lines.append("%s client=10.60.10.31 qtype=%s qname=%s rcode=NOERROR answer=\"10.60.10.20\""
                     % (stamp_text(stamp), qtype, name))
        entries.append((stamp, "10.60.10.31", name, 1 if qtype == "A" else 16))

    for index, chunk in enumerate(chunks(PAYLOAD)):
        stamp = start + index * 2
        qname = "%s.%s" % (chunk, TUNNEL_DOMAIN)
        answer = "\"-\""
        if index == 0:
            answer = "\"srv=ns1.t.hysl-exfil.lab;id=HYSL{dns_tunnel_c2_domain}\""
        lines.append("%s client=%s qtype=TXT qname=%s rcode=NOERROR answer=%s"
                     % (stamp_text(stamp), VICTIM, qname, answer))
        entries.append((stamp, VICTIM, qname, 16))

    with open(os.path.join(EVIDENCE_DIR, "dns-queries.log"), "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")
    with open(os.path.join(EVIDENCE_DIR, "capture.pcap"), "wb") as handle:
        handle.write(build_pcap(entries))
    log("sensor.evidence_ready", queries=len(lines), tunnel_domain=TUNNEL_DOMAIN)


class Handler(BaseHTTPRequestHandler):
    server_version = "hysl-dns-sensor/1.0"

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
            self._send(200, "HYSL DNS 取证台\n/evidence/dns-queries.log\n/evidence/capture.pcap\n")
            return
        if path == "/evidence/dns-queries.log":
            with open(os.path.join(EVIDENCE_DIR, "dns-queries.log"), "rb") as handle:
                self._send(200, handle.read())
            return
        if path == "/evidence/capture.pcap":
            with open(os.path.join(EVIDENCE_DIR, "capture.pcap"), "rb") as handle:
                self._send(200, handle.read(), "application/vnd.tcpdump.pcap")
            return
        self._send(404, "not found\n")


if __name__ == "__main__":
    generate_evidence()
    log("sensor.start", port=PORT)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
