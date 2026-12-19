import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, apiMode, errorMessage } from "../lib/api";
import { MOCK_FLAGS } from "../lib/mock/fixtures";
import { ErrorNote } from "./ui";

type Props = {
  instanceId: string;
  sceneKey: string;
  className?: string;
};

const THEME = {
  background: "#08080a",
  foreground: "#d6d6db",
  cursor: "#b02536",
  selectionBackground: "rgba(176,37,54,0.28)",
  black: "#141417",
  red: "#b02536",
  green: "#c9a227",
  yellow: "#c98b27",
  blue: "#8f3a44",
  magenta: "#a6515f",
  cyan: "#a35a5a",
  white: "#d9d9de",
  brightBlack: "#616168",
  brightRed: "#c94b56",
  brightGreen: "#d8a92a",
  brightYellow: "#d9a94a",
  brightBlue: "#a8515a",
  brightMagenta: "#b9616e",
  brightCyan: "#b87070",
  brightWhite: "#f2f2f4",
} as const;

function createTerminal(): Terminal {
  return new Terminal({
    cursorBlink: true,
    fontSize: 13,
    fontFamily: 'ui-monospace, "SFMono-Regular", "JetBrains Mono", Consolas, monospace',
    scrollback: 4000,
    theme: THEME,
  });
}

// 浏览器终端：优先走一次性票据 + WebSocket；mock 模式下切换为本地模拟 shell，便于离线演示。
export function TerminalView({ instanceId, sceneKey, className }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<"connecting" | "open" | "closed">("connecting");
  const [mockShell, setMockShell] = useState(apiMode() === "mock");

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | null = null;
    let termRef: Terminal | null = null;
    let fitAddon: FitAddon | null = null;
    let removeResize: (() => void) | undefined;
    let frame = 0;

    const mount = () => {
      if (!containerRef.current) return null;
      const instance = createTerminal();
      const fit = new FitAddon();
      fitAddon = fit;
      instance.loadAddon(fit);
      instance.open(containerRef.current);
      const safeFit = () => {
        try {
          fit.fit();
        } catch {
          // 终端已销毁或容器尚未布局完成，忽略这次尺寸计算
        }
      };
      safeFit();
      const handle = () => safeFit();
      window.addEventListener("resize", handle);
      removeResize = () => window.removeEventListener("resize", handle);
      return { instance, fit };
    };

    async function bootMock() {
      const mounted = mount();
      if (!mounted) return;
      const term = mounted.instance;
      termRef = term;
      term.writeln("\x1b[97m浩宇攻防实验室 · HYSL\x1b[0m  模拟终端");
      term.writeln(`\x1b[90m场景 ${sceneKey} · 实例 ${instanceId.slice(0, 8)}\x1b[0m`);
      term.writeln("\x1b[33m后端未连接，命令在本地模拟执行，仅用于界面演示。输入 help 查看可用命令。\x1b[0m");
      term.writeln("");

      let line = "";
      const flagValues = Object.values(MOCK_FLAGS[sceneKey] ?? {});
      const prompt = () => term.write("\r\n\x1b[97mtrainee@hysl\x1b[0m:\x1b[33m~\x1b[0m$ ");
      const run = (raw: string) => {
        const command = raw.trim();
        term.write("\r\n");
        if (!command) return;
        const lower = command.toLowerCase();
        if (lower === "help") {
          term.writeln("可用命令：id / whoami / uname -a / pwd / ls / env / cat /etc/hostname");
          term.writeln("          curl <url> / cat /flag / cat /opt/app/.host-id / echo <text> / history / clear");
        } else if (lower === "clear") {
          term.clear();
        } else if (lower === "whoami") {
          term.writeln("www-data");
        } else if (lower === "id") {
          term.writeln("uid=33(www-data) gid=33(www-data) groups=33(www-data)");
        } else if (lower.startsWith("uname")) {
          term.writeln("Linux hysl-demo-web-rce 6.8.0-hysl #1 SMP x86_64 GNU/Linux");
        } else if (lower === "pwd") {
          term.writeln("/opt/app");
        } else if (lower === "ls" || lower.startsWith("ls ")) {
          term.writeln("app  entrypoint.sh  healthcheck  public  routes.txt  templates");
        } else if (lower === "env") {
          term.writeln("APP_ENV=drill");
          term.writeln("APP_PORT=8080");
          term.writeln("DB_HOST=10.60.10.20");
          term.writeln("HINT_HOST_ID=/opt/app/.host-id");
        } else if (lower.includes("host=") && lower.includes("curl")) {
          term.writeln("HTTP/1.1 200 OK");
          term.writeln("Content-Type: text/plain");
          term.writeln("");
          term.writeln("uid=33(www-data) gid=33(www-data) groups=33(www-data)");
          term.writeln("\x1b[90m# 注入点已确认，可读取目标文件\x1b[0m");
        } else if (lower.includes("curl")) {
          term.writeln("HTTP/1.1 200 OK");
          term.writeln("<html><head><title>HAOYU Portal</title></head><body>ok</body></html>");
        } else if (lower === "cat /flag" || lower === "cat /root/flag") {
          term.writeln(`\x1b[32m${flagValues[0] ?? "HYSL{demo_flag}"}\x1b[0m`);
        } else if (lower === "cat /opt/app/.host-id" || lower === "cat /etc/hostname") {
          term.writeln(
            lower.includes("host-id")
              ? `\x1b[32m${flagValues[1] ?? flagValues[0] ?? "HYSL{demo_host}"}\x1b[0m`
              : "hysl-demo-web-rce",
          );
        } else if (lower.startsWith("echo ")) {
          term.writeln(raw.trim().slice(5));
        } else if (lower === "history") {
          term.writeln("  1  注入探测");
          term.writeln("  2  读取主机标识");
        } else {
          term.writeln(`bash: ${command}: command not found`);
        }
        prompt();
      };

      term.onData((data) => {
        for (const char of data) {
          if (char === "\r") {
            run(line);
            line = "";
          } else if (char === "\u007f") {
            if (line.length > 0) {
              line = line.slice(0, -1);
              term.write("\b \b");
            }
          } else if (char === "\u0003") {
            line = "";
            term.write("^C");
            prompt();
          } else if (char === "\u000c") {
            term.clear();
          } else if (char >= " " || char === "\t") {
            line += char;
            term.write(char);
          }
        }
      });

      prompt();
      setState("open");
      term.focus();
    }

    async function bootReal() {
      if (!containerRef.current) return;
      try {
        const ticket = await api.post<{ ticket: string; wsPath: string }>(`/api/v1/instances/${instanceId}/terminal-ticket`);
        if (disposed) return;
        if (apiMode() === "mock") {
          setMockShell(true);
          return;
        }
        const mounted = mount();
        if (!mounted) return;
        const term = mounted.instance;
        termRef = term;
        const fit = mounted.fit;
        void fit;

        const protocol = window.location.protocol === "https:" ? "wss" : "ws";
        socket = new WebSocket(`${protocol}://${window.location.host}${ticket.wsPath}?ticket=${ticket.ticket}`);
        socket.binaryType = "arraybuffer";

        const sendResize = () => {
          if (socket?.readyState === WebSocket.OPEN && term) {
            socket.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
          }
        };

        socket.onopen = () => {
          if (disposed) return;
          setState("open");
          term?.focus();
          sendResize();
        };
        socket.onmessage = (event) => {
          if (typeof event.data === "string") {
            if (event.data.startsWith("{")) {
              try {
                const payload = JSON.parse(event.data) as { type?: string; message?: string };
                if (payload.type === "error") {
                  setError(payload.message ?? "终端连接被拒绝");
                  return;
                }
              } catch {
                term?.write(event.data);
              }
              return;
            }
            term?.write(event.data);
            return;
          }
          term?.write(new Uint8Array(event.data as ArrayBuffer));
        };
        socket.onclose = () => {
          setState("closed");
          term?.writeln("\r\n\x1b[33m[连接已关闭]\x1b[0m");
        };
        socket.onerror = () => setError("终端连接异常，请确认实例仍在运行且容器运行时可用");

        term.onData((data) => {
          if (socket?.readyState === WebSocket.OPEN) socket.send(data);
        });

        const handleWindowResize = () => {
          try {
            fit.fit();
          } catch {
            // 终端已销毁时忽略
          }
          sendResize();
        };
        window.addEventListener("resize", handleWindowResize);
        removeResize = () => window.removeEventListener("resize", handleWindowResize);
      } catch (bootError) {
        if (!disposed) {
          if (apiMode() === "mock") setMockShell(true);
          else setError(errorMessage(bootError));
        }
      }
    }

    // 延迟一帧创建终端：React 严格模式的双次 effect 中，首次挂载会在清理时被取消，
    // 避免同一个容器内创建两个 xterm 实例。
    frame = window.requestAnimationFrame(() => {
      if (disposed) return;
      if (mockShell) void bootMock();
      else void bootReal();
    });

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      removeResize?.();
      socket?.close();
      fitAddon?.dispose();
      termRef?.dispose();
      containerRef.current?.replaceChildren();
    };
  }, [instanceId, sceneKey, mockShell]);

  return (
    <div className={className}>
      {error ? (
        <div className="mb-2">
          <ErrorNote>{error}</ErrorNote>
        </div>
      ) : null}
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[12px] uppercase tracking-[0.25em] text-cyber-300">browser terminal</span>
          <span className="text-[13px] text-mist-600">{sceneKey}</span>
          {mockShell ? <span className="rounded border border-amber-400/40 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[11px] text-amber-400">MOCK</span> : null}
        </div>
        <span className="text-[13px] text-mist-500">{state === "open" ? "已连接" : state === "closed" ? "已断开" : "连接中…"}</span>
      </div>
      <div ref={containerRef} className="min-h-0 flex-1 bg-[#070304] p-2" />
    </div>
  );
}

// 控制台终端弹窗：复用工作台终端，保留快速接入入口。
export function TerminalPanel({ instanceId, sceneKey, onClose }: { instanceId: string; sceneKey: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="浏览器终端"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/80 p-4 backdrop-blur-sm"
    >
      <div className="flex h-[80vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-ink-900 shadow-2xl">
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs uppercase tracking-widest text-cyber-300">browser terminal</span>
            <span className="text-sm text-mist-300">{sceneKey}</span>
            <span className="font-mono text-[13px] text-mist-600">{instanceId.slice(0, 8)}</span>
          </div>
          <button onClick={onClose} className="rounded-md border border-line px-3 py-1.5 text-xs text-mist-300 transition-colors hover:text-mist-100">
            关闭
          </button>
        </header>
        <TerminalView instanceId={instanceId} sceneKey={sceneKey} className="flex min-h-0 flex-1 flex-col" />
      </div>
    </div>
  );
}
