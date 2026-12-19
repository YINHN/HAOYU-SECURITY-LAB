import { useEffect, useRef, useState, type ReactNode } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import "@xterm/xterm/css/xterm.css";
import { api, apiMode, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { MOCK_FLAGS } from "../lib/mock/fixtures";
import { ErrorNote, StatusDot, cn } from "./ui";

type Props = {
  instanceId: string;
  sceneKey: string;
  targetKey?: string;
  channel?: "browser_terminal" | "jumpbox";
  className?: string;
};

type ConnState = "connecting" | "open" | "closed" | "reconnecting";

// 红队视觉主题：深底 + 红色光标/选区，同时保留可辨识的 ANSI 16 色，
// 让 256 色与真彩色应用（ls、grep、vim 等）保持正常色相。
const THEME = {
  background: "#08080a",
  foreground: "#d8d9de",
  cursor: "#e0475a",
  cursorAccent: "#08080a",
  selectionBackground: "rgba(176,37,54,0.32)",
  selectionForeground: "#ffffff",
  black: "#17171b",
  red: "#e04b5d",
  green: "#6fcf97",
  yellow: "#e3b341",
  blue: "#6aa8ff",
  magenta: "#c678dd",
  cyan: "#56c8d8",
  white: "#d8d9de",
  brightBlack: "#7a7a85",
  brightRed: "#ff6b7a",
  brightGreen: "#8fe6b0",
  brightYellow: "#f5d76e",
  brightBlue: "#8fc1ff",
  brightMagenta: "#e29bf0",
  brightCyan: "#7fe0ec",
  brightWhite: "#ffffff",
} as const;

const MIN_FONT = 11;
const MAX_FONT = 20;

const stateLabels: Record<ConnState, string> = {
  connecting: "连接中",
  open: "已连接",
  closed: "已断开",
  reconnecting: "重连中",
};

const stateTones: Record<ConnState, "cyan" | "jade" | "amber" | "rose"> = {
  connecting: "cyan",
  open: "jade",
  closed: "rose",
  reconnecting: "amber",
};

const channelLabels: Record<NonNullable<Props["channel"]>, string> = {
  browser_terminal: "浏览器终端",
  jumpbox: "跳板机",
};

function ToolButton({
  children,
  onClick,
  title,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className="border border-line px-2 py-1 font-mono text-[11px] leading-4 text-mist-400 transition-colors hover:border-cyber-400/45 hover:text-mist-100 disabled:cursor-not-allowed disabled:border-line disabled:text-mist-600"
    >
      {children}
    </button>
  );
}

function normalizePath(path: string): string {
  const parts: string[] = [];
  path.split("/").forEach((part) => {
    if (!part || part === ".") return;
    if (part === "..") parts.pop();
    else parts.push(part);
  });
  return `/${parts.join("/")}` || "/";
}

function serializeBuffer(term: Terminal): string {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  for (let index = 0; index < buffer.length; index += 1) {
    const line = buffer.getLine(index);
    if (line) lines.push(line.translateToString(true));
  }
  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

// 浏览器终端：优先走一次性票据 + WebSocket；mock 模式下切换为本地模拟 shell。
// 录制仍由后端在 WS 桥接层完成，这里只负责展示与交互。
export function TerminalView({ instanceId, sceneKey, targetKey, channel = "browser_terminal", className }: Props) {
  const { can } = useAuth();
  const canDownload = can("recording:read");
  const wrapperRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const sendResizeRef = useRef<(() => void) | null>(null);
  const pingAtRef = useRef(0);

  const [state, setState] = useState<ConnState>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [fontSize, setFontSize] = useState(13);
  const [size, setSize] = useState({ cols: 0, rows: 0 });
  const [hasSelection, setHasSelection] = useState(false);
  const [copied, setCopied] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [fullscreen, setFullscreen] = useState(false);
  const [mockShell, setMockShell] = useState(apiMode() === "mock");
  const [sessionNonce, setSessionNonce] = useState(0);

  const targetLabel = targetKey || sceneKey;
  const channelLabel = channelLabels[channel];

  function copySelection() {
    const term = termRef.current;
    const text = term?.getSelection();
    if (!term || !text) return;
    const fallback = () => {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
      } catch {
        // 浏览器拒绝复制时保持选区，用户仍可手动复制
      }
      area.remove();
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        },
        fallback,
      );
    } else {
      fallback();
    }
    term.focus();
  }

  async function pasteClipboard() {
    const term = termRef.current;
    if (!term) return;
    try {
      const text = await navigator.clipboard.readText();
      if (text) term.paste(text);
    } catch {
      setError("浏览器拒绝读取剪贴板，请使用系统粘贴（Ctrl+Shift+V）");
    }
    term.focus();
  }

  function openSearch() {
    setSearchOpen(true);
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }

  function closeSearch() {
    setSearchOpen(false);
    searchRef.current?.clearDecorations();
    termRef.current?.focus();
  }

  function downloadSession() {
    const term = termRef.current;
    if (!term) return;
    const blob = new Blob([serializeBuffer(term)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
    anchor.href = url;
    anchor.download = `hysl-terminal-${instanceId.slice(0, 8)}-${stamp}.log`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    const target = wrapperRef.current;
    if (target?.requestFullscreen) void target.requestFullscreen();
  }

  useEffect(() => {
    const onChange = () => {
      setFullscreen(Boolean(document.fullscreenElement));
      window.requestAnimationFrame(() => {
        try {
          fitRef.current?.fit();
        } catch {
          // 全屏切换时容器尚未完成布局，下一次 ResizeObserver 会再适配
        }
        sendResizeRef.current?.();
      });
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // 字号调整后重新适配列数并同步给后端，避免远端 TTY 尺寸与画面不一致。
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = fontSize;
    const frame = window.requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
      } catch {
        // 忽略布局未完成
      }
      sendResizeRef.current?.();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [fontSize]);

  useEffect(() => {
    let disposed = false;
    let reconnectTimer = 0;
    let pingTimer = 0;
    let latencyTimer = 0;
    let attempts = 0;
    let socket: WebSocket | null = null;
    let term: Terminal | null = null;
    let fit: FitAddon | null = null;
    let observer: ResizeObserver | null = null;
    let viewportHandler: (() => void) | null = null;
    let frame = 0;

    const safeFit = () => {
      try {
        fit?.fit();
      } catch {
        // 终端已销毁或容器尚未布局完成，忽略这次尺寸计算
      }
    };

    function mountTerminal(): Terminal | null {
      if (!hostRef.current) return null;
      const instance = new Terminal({
        cursorBlink: true,
        cursorStyle: "bar",
        cursorWidth: 2,
        fontSize,
        fontFamily: 'ui-monospace, "SFMono-Regular", "JetBrains Mono", "Cascadia Mono", Consolas, monospace',
        lineHeight: 1.25,
        scrollback: 5000,
        theme: THEME,
        allowProposedApi: true,
        macOptionIsMeta: true,
        rightClickSelectsWord: true,
      });
      const nextFit = new FitAddon();
      const search = new SearchAddon();
      instance.loadAddon(nextFit);
      instance.loadAddon(search);
      instance.loadAddon(
        new WebLinksAddon((event, uri) => {
          event.preventDefault();
          window.open(uri, "_blank", "noopener,noreferrer");
        }),
      );
      const unicode = new Unicode11Addon();
      instance.loadAddon(unicode);
      instance.unicode.activeVersion = "11";
      instance.open(hostRef.current);
      termRef.current = instance;
      fitRef.current = nextFit;
      searchRef.current = search;
      fit = nextFit;
      term = instance;
      instance.onResize(({ cols, rows }) => setSize({ cols, rows }));
      instance.onSelectionChange(() => setHasSelection(Boolean(instance.getSelection())));
      safeFit();
      setSize({ cols: instance.cols, rows: instance.rows });

      // 容器尺寸变化（侧栏、全屏、软键盘）时重新适配，并向后端发送 resize。
      observer = new ResizeObserver(() => {
        safeFit();
        sendResizeRef.current?.();
      });
      observer.observe(hostRef.current);

      // 移动端软键盘会压缩可视区域：把终端滚到底并保证输入行不被键盘遮挡。
      viewportHandler = () => {
        safeFit();
        term?.scrollToBottom();
        wrapperRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
      };
      window.visualViewport?.addEventListener("resize", viewportHandler);

      instance.attachCustomKeyEventHandler((event) => {
        if (event.type !== "keydown") return true;
        const ctrl = event.ctrlKey || event.metaKey;
        const key = event.key.toLowerCase();
        if (ctrl && key === "f") {
          event.preventDefault();
          openSearch();
          return false;
        }
        if (ctrl && event.shiftKey && key === "c") {
          event.preventDefault();
          copySelection();
          return false;
        }
        if (ctrl && event.shiftKey && key === "v") {
          event.preventDefault();
          void pasteClipboard();
          return false;
        }
        // 有选区时 Ctrl+C 复制；无选区时交回终端发送 SIGINT。
        if (ctrl && key === "c" && instance.hasSelection()) {
          event.preventDefault();
          copySelection();
          return false;
        }
        // Ctrl+L 等控制键原样交给 shell 处理。
        return true;
      });

      return instance;
    }

    function bootMock(instance: Terminal) {
      setState("open");
      setLatency(18 + Math.floor(Math.random() * 12));
      latencyTimer = window.setInterval(() => setLatency(12 + Math.floor(Math.random() * 26)), 4000);
      instance.writeln("\x1b[1;31m浩宇攻防实验室 · HYSL\x1b[0m  \x1b[90m模拟终端（MOCK）\x1b[0m");
      instance.writeln(`\x1b[90m场景 ${sceneKey} · 靶标 ${targetLabel} · 实例 ${instanceId.slice(0, 8)}\x1b[0m`);
      instance.writeln("\x1b[33m后端未连接，命令在本地模拟执行。输入 \x1b[36mhelp\x1b[33m 查看可用命令。\x1b[0m");
      instance.writeln("");

      const host = targetLabel;
      const flagValues = Object.values(MOCK_FLAGS[sceneKey] ?? {});
      const history: string[] = [];
      let cwd = "/opt/app";
      let line = "";

      const prompt = () =>
        instance.write(
          `\r\n\x1b[1;32mtrainee@${host}\x1b[0m:\x1b[1;36m${cwd}\x1b[0m$ `,
        );
      const echo = (text: string) => instance.write(`\x1b[1;37m${text}\x1b[0m`);

      const run = (raw: string) => {
        const command = raw.trim();
        instance.write("\r\n");
        if (!command) return;
        history.push(command);
        const lower = command.toLowerCase();
        if (lower === "help") {
          instance.writeln("\x1b[36m可用命令：\x1b[0m");
          instance.writeln("  id / whoami / uname -a / pwd / cd <dir> / ls / env / history / date / clear");
          instance.writeln("  curl <url> / echo <text> / cat /flag / cat /opt/app/.host-id / cat /etc/hostname");
        } else if (lower === "clear") {
          instance.clear();
        } else if (lower === "whoami") {
          instance.writeln("\x1b[1;36mwww-data\x1b[0m");
        } else if (lower === "id") {
          instance.writeln("\x1b[36muid=33(www-data) gid=33(www-data) groups=33(www-data)\x1b[0m");
        } else if (lower.startsWith("uname")) {
          instance.writeln("Linux hysl-demo-web-rce 6.8.0-hysl #1 SMP x86_64 GNU/Linux");
        } else if (lower === "pwd") {
          instance.writeln(`\x1b[36m${cwd}\x1b[0m`);
        } else if (lower === "cd" || lower.startsWith("cd ")) {
          const target = command.slice(2).trim();
          if (!target || target === "~") cwd = "/opt/app";
          else if (target.startsWith("/")) cwd = normalizePath(target);
          else cwd = normalizePath(`${cwd}/${target}`);
        } else if (lower === "ls" || lower.startsWith("ls ")) {
          instance.writeln("\x1b[1;34mapp\x1b[0m  \x1b[1;34mpublic\x1b[0m  \x1b[1;34mtemplates\x1b[0m  entrypoint.sh  healthcheck  routes.txt");
        } else if (lower === "env") {
          instance.writeln("\x1b[33mAPP_ENV\x1b[0m=drill");
          instance.writeln("\x1b[33mAPP_PORT\x1b[0m=8080");
          instance.writeln("\x1b[33mDB_HOST\x1b[0m=10.60.10.20");
          instance.writeln("\x1b[33mHINT_HOST_ID\x1b[0m=/opt/app/.host-id");
        } else if (lower.includes("host=") && lower.includes("curl")) {
          instance.writeln("HTTP/1.1 200 OK");
          instance.writeln("Content-Type: text/plain");
          instance.writeln("");
          instance.writeln("uid=33(www-data) gid=33(www-data) groups=33(www-data)");
          instance.writeln("\x1b[90m# 注入点已确认，可读取目标文件\x1b[0m");
        } else if (lower.includes("curl")) {
          instance.writeln("HTTP/1.1 200 OK");
          instance.writeln("<html><head><title>HAOYU Portal</title></head><body>ok</body></html>");
        } else if (lower === "cat /flag" || lower === "cat /root/flag") {
          instance.writeln(`\x1b[1;32m${flagValues[0] ?? "HYSL{demo_flag}"}\x1b[0m`);
        } else if (lower === "cat /opt/app/.host-id" || lower === "cat /etc/hostname") {
          instance.writeln(
            lower.includes("host-id")
              ? `\x1b[1;32m${flagValues[1] ?? flagValues[0] ?? "HYSL{demo_host}"}\x1b[0m`
              : "hysl-demo-web-rce",
          );
        } else if (lower.startsWith("echo ")) {
          instance.writeln(command.slice(5));
        } else if (lower === "history") {
          history.forEach((item, index) => instance.writeln(`  ${String(index + 1).padStart(2, " ")}  ${item}`));
        } else if (lower === "date") {
          instance.writeln(new Date().toString());
        } else {
          instance.writeln(`\x1b[31mbash: ${command}: command not found\x1b[0m`);
        }
        prompt();
      };

      instance.onData((data) => {
        for (const char of data) {
          if (char === "\r") {
            run(line);
            line = "";
          } else if (char === "\u007f") {
            if (line.length > 0) {
              line = line.slice(0, -1);
              instance.write("\b \b");
            }
          } else if (char === "\u0003") {
            line = "";
            instance.write("\x1b[1;37m^C\x1b[0m");
            prompt();
          } else if (char === "\u000c") {
            instance.clear();
            prompt();
          } else if (char >= " ") {
            line += char;
            echo(char);
          }
        }
      });

      prompt();
      instance.focus();
    }

    function stopPing() {
      if (pingTimer) window.clearInterval(pingTimer);
      pingTimer = 0;
    }

    function startPing(target: WebSocket) {
      stopPing();
      const ping = () => {
        if (target.readyState !== WebSocket.OPEN) return;
        pingAtRef.current = Date.now();
        target.send(JSON.stringify({ type: "ping" }));
      };
      ping();
      pingTimer = window.setInterval(ping, 5000);
    }

    async function connectReal() {
      if (disposed) return;
      setState(attempts === 0 ? "connecting" : "reconnecting");
      try {
        const ticket = await api.post<{ ticket: string; wsPath: string }>(
          `/api/v1/instances/${instanceId}/terminal-ticket`,
        );
        if (disposed) return;
        if (apiMode() === "mock") {
          setMockShell(true);
          return;
        }
        const protocol = window.location.protocol === "https:" ? "wss" : "ws";
        socket = new WebSocket(`${protocol}://${window.location.host}${ticket.wsPath}?ticket=${ticket.ticket}`);
        socketRef.current = socket;
        socket.binaryType = "arraybuffer";
        let rejected = false;

        const sendResize = () => {
          if (socket?.readyState === WebSocket.OPEN && term) {
            socket.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
          }
        };
        sendResizeRef.current = sendResize;

        socket.onopen = () => {
          if (disposed) return;
          attempts = 0;
          setState("open");
          term?.focus();
          sendResize();
          if (socket) startPing(socket);
        };

        socket.onmessage = (event) => {
          if (typeof event.data === "string") {
            if (event.data.startsWith("{")) {
              try {
                const payload = JSON.parse(event.data) as { type?: string; message?: string };
                if (payload.type === "error") {
                  rejected = true;
                  setError(payload.message ?? "终端连接被拒绝");
                  return;
                }
                if (payload.type === "pong") {
                  if (pingAtRef.current > 0) setLatency(Math.max(1, Date.now() - pingAtRef.current));
                  return;
                }
                return;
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
          stopPing();
          setLatency(null);
          if (disposed) return;
          if (rejected) {
            setState("closed");
            term?.writeln("\r\n\x1b[31m[会话已结束，请检查实例状态后重连]\x1b[0m");
            return;
          }
          if (attempts >= 5) {
            setState("closed");
            setError("终端多次重连失败，请点击重连手动重试");
            return;
          }
          attempts += 1;
          const delay = Math.min(10000, 800 * 2 ** (attempts - 1));
          setState("reconnecting");
          term?.writeln(
            `\r\n\x1b[33m[连接已断开，${Math.round(delay / 1000)}s 后自动重连（第 ${attempts} 次）]\x1b[0m`,
          );
          reconnectTimer = window.setTimeout(() => void connectReal(), delay);
        };

        socket.onerror = () => {
          if (!disposed) setError("终端连接异常，请确认实例仍在运行且容器运行时可用");
        };
      } catch (bootError) {
        if (disposed) return;
        if (apiMode() === "mock") {
          setMockShell(true);
          return;
        }
        setState("closed");
        setError(errorMessage(bootError));
      }
    }

    // 延迟一帧创建终端：React 严格模式的双次 effect 中，首次挂载会在清理时被取消，
    // 避免同一个容器内创建两个 xterm 实例。
    frame = window.requestAnimationFrame(() => {
      if (disposed) return;
      const mounted = mountTerminal();
      if (!mounted) return;
      if (mockShell) bootMock(mounted);
      else void connectReal();
    });

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      stopPing();
      if (latencyTimer) window.clearInterval(latencyTimer);
      observer?.disconnect();
      if (viewportHandler) window.visualViewport?.removeEventListener("resize", viewportHandler);
      socket?.close();
      socketRef.current = null;
      sendResizeRef.current = null;
      searchRef.current?.clearDecorations();
      searchRef.current?.dispose();
      searchRef.current = null;
      fitRef.current?.dispose();
      fitRef.current = null;
      termRef.current?.dispose();
      termRef.current = null;
      hostRef.current?.replaceChildren();
    };
    // fontSize 由独立 effect 更新，不触发会话重建。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instanceId, sceneKey, targetKey, mockShell, sessionNonce]);

  return (
    <div
      ref={wrapperRef}
      className={cn(
        "flex w-full min-w-0 max-w-full flex-col overflow-hidden border border-line bg-[#08080a]",
        fullscreen ? "h-screen w-screen border-0" : "",
        className,
      )}
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-[#0b0b0e] px-2 py-1.5">
        <div className="flex min-w-0 items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em]">
          <span className="text-cyber-300">browser terminal</span>
          {mockShell ? (
            <span className="border border-amber-400/40 bg-amber-400/10 px-1.5 py-0.5 text-amber-400">MOCK</span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <ToolButton title="复制选中内容 (Ctrl+Shift+C)" onClick={copySelection} disabled={!hasSelection}>
            {copied ? "已复制" : "复制"}
          </ToolButton>
          <ToolButton title="粘贴 (Ctrl+Shift+V)" onClick={() => void pasteClipboard()}>
            粘贴
          </ToolButton>
          <ToolButton title="清屏" onClick={() => termRef.current?.clear()}>
            清屏
          </ToolButton>
          <ToolButton title="查找 (Ctrl+F)" onClick={openSearch}>
            查找
          </ToolButton>
          <ToolButton title="减小字号" onClick={() => setFontSize((value) => Math.max(MIN_FONT, value - 1))} disabled={fontSize <= MIN_FONT}>
            A-
          </ToolButton>
          <ToolButton title="增大字号" onClick={() => setFontSize((value) => Math.min(MAX_FONT, value + 1))} disabled={fontSize >= MAX_FONT}>
            A+
          </ToolButton>
          <ToolButton title={fullscreen ? "退出全屏" : "全屏"} onClick={toggleFullscreen}>
            {fullscreen ? "退出全屏" : "全屏"}
          </ToolButton>
          <ToolButton
            title="重新连接终端"
            onClick={() => {
              setError(null);
              setLatency(null);
              setSessionNonce((value) => value + 1);
            }}
          >
            重连
          </ToolButton>
          {canDownload ? (
            <ToolButton title="下载本地会话记录（不含服务端录制文件）" onClick={downloadSession}>
              下载
            </ToolButton>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-[#08080a] px-3 py-1 font-mono text-[11px] text-mist-500">
        <span className="flex items-center gap-1.5">
          <StatusDot tone={stateTones[state]} />
          {stateLabels[state]}
        </span>
        <span>延迟 {latency != null ? `${latency}ms` : "—"}</span>
        <span>通道 {channelLabel}</span>
        <span className="truncate">靶标 {targetLabel}</span>
        <span className="ml-auto text-mist-600">
          {size.cols}×{size.rows}
        </span>
      </div>

      {error ? (
        <div className="border-b border-line px-2 py-1.5">
          <ErrorNote>{error}</ErrorNote>
        </div>
      ) : null}

      <div className="relative min-h-0 w-full flex-1 overflow-x-auto overflow-y-hidden">
        <div ref={hostRef} className="h-full w-full min-w-[560px] overflow-hidden p-2" />
        {searchOpen ? (
          <div className="absolute right-2 top-2 z-20 flex items-center gap-1 border border-line-strong bg-ink-900/95 px-1.5 py-1 shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                searchRef.current?.findNext(event.target.value, { incremental: true });
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (event.shiftKey) searchRef.current?.findPrevious(searchQuery);
                  else searchRef.current?.findNext(searchQuery);
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  closeSearch();
                }
              }}
              placeholder="查找终端内容"
              aria-label="查找终端内容"
              className="h-7 w-36 bg-transparent px-1 font-mono text-[12px] text-mist-100 outline-none placeholder:text-mist-600 sm:w-44"
            />
            <ToolButton title="上一个" onClick={() => searchRef.current?.findPrevious(searchQuery)}>
              ↑
            </ToolButton>
            <ToolButton title="下一个" onClick={() => searchRef.current?.findNext(searchQuery)}>
              ↓
            </ToolButton>
            <ToolButton title="关闭查找" onClick={closeSearch}>
              ×
            </ToolButton>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// 控制台终端弹窗：复用工作台终端，保留快速接入入口。
export function TerminalPanel({
  instanceId,
  sceneKey,
  targetKey,
  onClose,
}: {
  instanceId: string;
  sceneKey: string;
  targetKey?: string;
  onClose: () => void;
}) {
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
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-xs uppercase tracking-widest text-cyber-300">browser terminal</span>
            <span className="text-sm text-mist-300">{sceneKey}</span>
            <span className="font-mono text-[13px] text-mist-500">靶标 {targetKey ?? sceneKey}</span>
            <span className="font-mono text-[13px] text-mist-600">{instanceId.slice(0, 8)}</span>
          </div>
          <button onClick={onClose} className="rounded-md border border-line px-3 py-1.5 text-xs text-mist-300 transition-colors hover:text-mist-100">
            关闭
          </button>
        </header>
        <TerminalView
          instanceId={instanceId}
          sceneKey={sceneKey}
          targetKey={targetKey}
          className="flex min-h-0 flex-1 flex-col border-0"
        />
      </div>
    </div>
  );
}
