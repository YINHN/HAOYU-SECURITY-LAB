import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, errorMessage } from "../lib/api";
import { Button, ErrorNote } from "./ui";

type Props = {
  instanceId: string;
  sceneKey: string;
  onClose: () => void;
};

// TerminalPanel 通过一次性票据建立 WebSocket，与容器 TTY 双向桥接。
export function TerminalPanel({ instanceId, sceneKey, onClose }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<"connecting" | "open" | "closed">("connecting");

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | null = null;
    let term: Terminal | null = null;
    let removeResize: (() => void) | undefined;

    async function boot() {
      try {
        const ticket = await api.post<{ ticket: string; wsPath: string }>(`/api/v1/instances/${instanceId}/terminal-ticket`);
        if (disposed || !containerRef.current) return;

        term = new Terminal({
          cursorBlink: true,
          fontSize: 13,
          fontFamily: 'ui-monospace, "JetBrains Mono", Consolas, monospace',
          scrollback: 4000,
          theme: {
            background: "#05080f",
            foreground: "#d7e3f5",
            cursor: "#3dd6f5",
            selectionBackground: "rgba(61,214,245,0.25)",
            black: "#0a0f1a",
            brightBlack: "#41536e",
          },
        });
        const fit = new FitAddon();
        term.loadAddon(fit);
        term.open(containerRef.current);
        fit.fit();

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
          fit.fit();
          sendResize();
        };
        window.addEventListener("resize", handleWindowResize);
        removeResize = () => window.removeEventListener("resize", handleWindowResize);
      } catch (bootError) {
        setError(errorMessage(bootError));
      }
    }

    boot();
    return () => {
      disposed = true;
      removeResize?.();
      socket?.close();
      term?.dispose();
    };
  }, [instanceId]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/80 p-4 backdrop-blur-sm">
      <div className="flex h-[80vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-ink-900 shadow-2xl">
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs uppercase tracking-widest text-cyber-300">browser terminal</span>
            <span className="text-sm text-mist-300">{sceneKey}</span>
            <span className="font-mono text-[11px] text-mist-600">{instanceId.slice(0, 8)}</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[11px] text-mist-500">
              {state === "open" ? "已连接" : state === "closed" ? "已断开" : "连接中…"}
            </span>
            <Button variant="ghost" size="sm" onClick={onClose}>
              关闭
            </Button>
          </div>
        </header>
        {error ? (
          <div className="px-4 pt-3">
            <ErrorNote>{error}</ErrorNote>
          </div>
        ) : null}
        <div ref={containerRef} className="min-h-0 flex-1 bg-[#05080f] p-2" />
      </div>
    </div>
  );
}
