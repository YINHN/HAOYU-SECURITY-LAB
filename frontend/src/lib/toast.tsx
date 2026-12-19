import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "../components/ui";

// 全局提示：固定顶部居中，层级高于弹窗；成功 / 失败都走这里，不再占用页面文档流。
export type ToastTone = "success" | "error" | "info";

type ToastItem = { id: number; tone: ToastTone; message: string };

type ToastApi = {
  push: (message: string, tone?: ToastTone) => void;
  success: (message: string) => void;
  error: (message: string) => void;
};

const ToastContext = createContext<ToastApi | null>(null);

const toneStyles: Record<ToastTone, string> = {
  success: "border-jade-400/45 bg-[#0c1512]/95 text-jade-400",
  error: "border-rose-400/45 bg-[#160b0d]/95 text-rose-400",
  info: "border-cyber-400/45 bg-[#120c0e]/95 text-cyber-300",
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const timers = useRef<number[]>([]);

  const dismiss = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (message: string, tone: ToastTone = "info") => {
      const id = seq.current + 1;
      seq.current = id;
      setItems((current) => [...current.slice(-2), { id, tone, message }]);
      const timer = window.setTimeout(() => dismiss(id), tone === "error" ? 7000 : 4500);
      timers.current.push(timer);
    },
    [dismiss],
  );

  useEffect(
    () => () => {
      timers.current.forEach((timer) => window.clearTimeout(timer));
    },
    [],
  );

  const api = useMemo<ToastApi>(
    () => ({
      push,
      success: (message: string) => push(message, "success"),
      error: (message: string) => push(message, "error"),
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      {createPortal(
        <div
          className="pointer-events-none fixed inset-x-0 top-0 z-[80] flex justify-center px-4"
          style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 0.75rem)" }}
        >
          <div className="flex w-full max-w-xl flex-col gap-2" aria-live="assertive" aria-atomic="false">
            {items.map((item) => (
              <div
                key={item.id}
                role={item.tone === "error" ? "alert" : "status"}
                className={cn(
                  "pointer-events-auto flex items-start gap-3 border px-3.5 py-2.5 shadow-[0_16px_40px_-18px_rgba(0,0,0,0.9)] backdrop-blur-md",
                  toneStyles[item.tone],
                )}
              >
                <span
                  className={cn(
                    "mt-1.5 h-1.5 w-1.5 shrink-0",
                    item.tone === "success" ? "bg-jade-400" : item.tone === "error" ? "bg-rose-400" : "bg-cyber-400",
                  )}
                />
                <p className="min-w-0 flex-1 text-[12.5px] leading-6">{item.message}</p>
                <button
                  onClick={() => dismiss(item.id)}
                  aria-label="关闭提示"
                  className="shrink-0 border border-current px-1.5 font-mono text-[10px] uppercase tracking-[0.12em] opacity-60 transition-opacity hover:opacity-100"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast 必须在 ToastProvider 内使用");
  return context;
}
