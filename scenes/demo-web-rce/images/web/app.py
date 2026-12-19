"""示例靶标：带命令注入点的极简 Web 服务。

仅用于授权范围内的攻防演练，故意保留不安全实现，禁止用于生产环境。
"""

from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse
import subprocess

FLAG = "HYSL{rce_via_parameter_injection}"
HOST_FLAG = "HYSL{host_identity_recovered}"


class Handler(BaseHTTPRequestHandler):
    def _send(self, status, body):
        payload = body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/healthz":
            self._send(200, "ok")
            return
        if parsed.path == "/":
            self._send(200, "HYSL demo target\nGET /ping?host=<value> 用于诊断\n")
            return
        if parsed.path == "/ping":
            params = parse_qs(parsed.query)
            host = (params.get("host") or [""])[0]
            if not host:
                self._send(400, "missing host")
                return
            # 故意拼接命令，形成命令注入点
            output = subprocess.run(
                f"echo pinging {host} && echo {FLAG}",
                shell=True, capture_output=True, text=True, timeout=5,
            )
            self._send(200, output.stdout + output.stderr)
            return
        if parsed.path == "/host-id":
            self._send(200, HOST_FLAG)
            return
        self._send(404, "not found")

    def log_message(self, fmt, *args):  # 保持镜像日志干净
        return


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
