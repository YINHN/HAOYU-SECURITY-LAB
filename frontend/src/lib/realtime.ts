import { useEffect, useRef, useState } from "react";
import { api } from "./api";

export type RealtimeEvent = {
  type: string;
  topic: string;
  at: string;
  data?: Record<string, unknown>;
};

// useRealtime 建立事件通道：先用访问令牌换一次性票据，再握手 WebSocket。
export function useRealtime(enabled: boolean) {
  const [events, setEvents] = useState<RealtimeEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const connect = async () => {
      try {
        const { ticket } = await api.post<{ ticket: string }>("/api/v1/realtime/ticket");
        const protocol = window.location.protocol === "https:" ? "wss" : "ws";
        const socket = new WebSocket(`${protocol}://${window.location.host}/ws/v1/events?ticket=${ticket}`);
        socketRef.current = socket;
        socket.onopen = () => setConnected(true);
        socket.onmessage = (message) => {
          try {
            const event = JSON.parse(message.data) as RealtimeEvent;
            setEvents((previous) => [event, ...previous].slice(0, 80));
          } catch {
            // 忽略非 JSON 帧
          }
        };
        socket.onclose = () => {
          setConnected(false);
          if (!closed) timer = setTimeout(connect, 4000);
        };
        socket.onerror = () => socket.close();
      } catch {
        if (!closed) timer = setTimeout(connect, 8000);
      }
    };

    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      socketRef.current?.close();
    };
  }, [enabled]);

  return { events, connected };
}
