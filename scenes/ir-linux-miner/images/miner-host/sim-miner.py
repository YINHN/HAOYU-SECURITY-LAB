#!/usr/bin/env python3
"""演练用「挖矿」模拟器（无害实现）。

不做任何哈希计算、不占用 CPU 算力，只按固定间隔向演练矿池模拟服务发送心跳，
用于应急场景中的进程、配置与连接排查。

关卡标识（进程 IOC）：HYSL{miner_process_cpu_ioc}
"""
import json
import os
import socket
import sys
import time

CONFIG_PATH = "/opt/.sysupdate/config.json"


def peer(key):
    instance = os.getenv("HYSL_INSTANCE_ID", "")
    if instance:
        return "hysl-%s-%s" % (instance[:8], key)
    return key


def load_config():
    with open(CONFIG_PATH, "r", encoding="utf-8") as handle:
        return json.load(handle)


def heartbeat(config):
    host = peer("pool-sim")
    payload = json.dumps({
        "wallet": config["wallet"],
        "worker": "hysl-lab",
        "hashrate": 0,
        "ts": int(time.time()),
    }) + "\n"
    try:
        with socket.create_connection((host, 3333), timeout=3) as sock:
            sock.sendall(payload.encode())
            sock.settimeout(3)
            sock.recv(1024)
    except OSError as exc:
        print("pool connection failed: %s" % exc, flush=True)


def main():
    config = load_config()
    if "--once" in sys.argv:
        heartbeat(config)
        return
    while True:
        heartbeat(config)
        time.sleep(10)


if __name__ == "__main__":
    main()
