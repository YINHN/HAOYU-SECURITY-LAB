// 统一 API 客户端：信封解包、访问令牌注入、刷新令牌轮换。
// 后端返回的错误一律上抛；仅当显式开启 VITE_HYSL_FALLBACK 且发生网络错误时，
// 才按路径降级到 mock 适配层，并对外暴露当前实际服务模式。
import { useSyncExternalStore } from "react";
import { hasMockRoute, MockError, resolveMock } from "./mock";

export type Envelope<T> = {
  code: string;
  message: string;
  data: T;
  details?: unknown;
  requestId?: string;
};

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const SESSION_KEY = "hysl.session";

export type Session = {
  accessToken: string;
  refreshToken: string;
  expiresIn?: number;
};

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export function saveSession(session: Session) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

// ---------------------------------------------------------------------------
// 服务模式：http（真实后端） / mock（本地适配层）
// ---------------------------------------------------------------------------

export type ApiMode = "http" | "mock";

const flagOn = (value: unknown) => {
  const normalized = String(value ?? "").trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "on";
};

const MOCK_ON = flagOn(import.meta.env.VITE_HYSL_MOCK);
// 降级必须显式开启：未配置时后端错误一律上抛，避免真实故障被 mock 掩盖。
const FALLBACK_ENABLED = flagOn(import.meta.env.VITE_HYSL_FALLBACK);

let mode: ApiMode = MOCK_ON ? "mock" : "http";
const modeListeners = new Set<() => void>();

function setMode(next: ApiMode) {
  if (mode === next) return;
  mode = next;
  modeListeners.forEach((listener) => listener());
}

export function apiMode(): ApiMode {
  return mode;
}

export function useApiMode(): ApiMode {
  return useSyncExternalStore(
    (listener) => {
      modeListeners.add(listener);
      return () => modeListeners.delete(listener);
    },
    () => mode,
    () => mode,
  );
}

function fromMock<T>(method: string, path: string, body: unknown, form?: FormData): T {
  try {
    const result = resolveMock(method, path, body, form);
    if (!result) throw new ApiError("HYSL-SYS-9002", `接口尚未就绪：${method} ${path}`, 501);
    setMode("mock");
    return result.data as T;
  } catch (error) {
    if (error instanceof MockError) throw new ApiError(error.code, error.message, error.status, error.details);
    throw error;
  }
}

// 仅网络错误可触发降级：HTTP 错误码代表后端已明确应答，必须把错误交还调用方。
function canFallback(method: string, path: string): boolean {
  return FALLBACK_ENABLED && hasMockRoute(method, path);
}

let refreshing: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  if (mode === "mock") return true;
  const session = loadSession();
  if (!session?.refreshToken) return false;
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const response = await fetch("/api/v1/auth/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken: session.refreshToken }),
        });
        if (!response.ok) {
          clearSession();
          window.dispatchEvent(new Event("hysl:session-expired"));
          return false;
        }
        const payload = (await response.json()) as Envelope<{ token: Session }>;
        saveSession(payload.data.token);
        return true;
      } catch {
        return false;
      } finally {
        refreshing = null;
      }
    })();
  }
  return refreshing;
}

type RequestOptions = {
  method?: string;
  body?: unknown;
  form?: FormData;
  skipAuth?: boolean;
  retry?: boolean;
  signal?: AbortSignal;
};

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";

  if (mode === "mock") return fromMock<T>(method, path, options.body, options.form);

  const headers: Record<string, string> = {};
  if (!options.form && options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const session = loadSession();
  if (session && !options.skipAuth) {
    headers.Authorization = `Bearer ${session.accessToken}`;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: options.form ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (canFallback(method, path)) return fromMock<T>(method, path, options.body, options.form);
    throw new ApiError("HYSL-SYS-9002", "无法连接平台服务，请确认后端已启动", 0);
  }

  let payload: Envelope<T> | null = null;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    payload = (await response.json()) as Envelope<T>;
  }

  if (response.status === 401 && options.retry !== false && session && !options.skipAuth) {
    if (await refreshSession()) {
      return request<T>(path, { ...options, retry: false });
    }
  }

  if (!response.ok) {
    // 后端返回了明确状态：保留错误码与信息，不做 mock 降级。
    const code = payload?.code ?? `HTTP-${response.status}`;
    const message = payload?.message ?? `请求失败（HTTP ${response.status}）`;
    throw new ApiError(code, message, response.status, payload?.details);
  }

  // 静态站点把 /api 回退成 index.html 时视为后端契约异常，同样不降级。
  if (!payload) {
    throw new ApiError("HYSL-SYS-9002", "接口返回格式异常，请确认后端服务", response.status);
  }
  setMode("http");
  return (payload.data ?? ({} as T)) as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: "PATCH", body }),
  postForm: <T>(path: string, form: FormData) => request<T>(path, { method: "POST", form }),
  mode: apiMode,
  useMode: useApiMode,
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof MockError) return error.message;
  if (error instanceof Error) return error.message;
  return "未知错误";
}

// downloadFile 携带访问令牌下载归档文件（HTML/PDF），401 时先尝试刷新令牌。
// mock 模式下由适配层返回 data URL，页面无需感知差异。
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  if (mode === "mock") {
    const result = resolveMock("GET", path, undefined);
    const data = result?.data as { downloadUrl?: string; filename?: string } | undefined;
    if (!data?.downloadUrl) throw new ApiError("HYSL-SYS-9002", `下载接口尚未就绪：${path}`, 501);
    saveDownload(data.downloadUrl, data.filename ?? fallbackName);
    return;
  }

  const doFetch = (token?: string) =>
    fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

  let response = await doFetch(loadSession()?.accessToken);
  if (response.status === 401 && loadSession()) {
    if (await refreshSession()) {
      response = await doFetch(loadSession()?.accessToken);
    }
  }
  if (!response.ok) {
    let code = `HTTP-${response.status}`;
    let message = `下载失败（HTTP ${response.status}）`;
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const payload = (await response.json()) as Envelope<unknown>;
      code = payload.code ?? code;
      message = payload.message ?? message;
    }
    throw new ApiError(code, message, response.status);
  }

  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  saveBlob(await response.blob(), match?.[1] ?? fallbackName);
}

// uploadForm 以 multipart 上传并回传进度百分比：镜像导入等大文件需要真实进度条。
// mock 模式下用定时器模拟进度，最终仍交给适配层按 multipart 字段解析。
export async function uploadForm<T>(path: string, form: FormData, onProgress?: (percent: number) => void): Promise<T> {
  if (mode === "mock") {
    const steps = [0, 24, 58, 83];
    for (const step of steps) {
      onProgress?.(step);
      await new Promise((resolve) => window.setTimeout(resolve, 140));
    }
    const data = fromMock<T>("POST", path, undefined, form);
    onProgress?.(100);
    return data;
  }

  const session = loadSession();
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path);
    if (session) xhr.setRequestHeader("Authorization", `Bearer ${session.accessToken}`);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
    };
    xhr.onerror = () => reject(new ApiError("HYSL-SYS-9002", "上传失败，请检查网络与后端服务", 0));
    xhr.onload = () => {
      let payload: Envelope<T> | null = null;
      try {
        payload = JSON.parse(xhr.responseText) as Envelope<T>;
      } catch {
        payload = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && payload) {
        onProgress?.(100);
        setMode("http");
        resolve((payload.data ?? ({} as T)) as T);
        return;
      }
      reject(
        new ApiError(
          payload?.code ?? `HTTP-${xhr.status}`,
          payload?.message ?? `上传失败（HTTP ${xhr.status}）`,
          xhr.status,
          payload?.details,
        ),
      );
    };
    xhr.send(form);
  });
}

// downloadExport 以 POST 条件导出 zip：后端直接返回二进制，mock 返回数据 URL。
export async function downloadExport(path: string, body: unknown, fallbackName: string): Promise<void> {
  if (mode === "mock") {
    const result = resolveMock("POST", path, body);
    const data = result?.data as { downloadUrl?: string; filename?: string } | undefined;
    if (!data?.downloadUrl) throw new ApiError("HYSL-SYS-9002", `导出接口尚未就绪：${path}`, 501);
    saveDownload(data.downloadUrl, data.filename ?? fallbackName);
    return;
  }

  const doFetch = (token?: string) =>
    fetch(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body ?? {}),
    });

  let response = await doFetch(loadSession()?.accessToken);
  if (response.status === 401 && loadSession()) {
    if (await refreshSession()) response = await doFetch(loadSession()?.accessToken);
  }
  if (!response.ok) {
    let code = `HTTP-${response.status}`;
    let message = `导出失败（HTTP ${response.status}）`;
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const payload = (await response.json()) as Envelope<unknown>;
      code = payload.code ?? code;
      message = payload.message ?? message;
    }
    throw new ApiError(code, message, response.status);
  }
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  saveBlob(await response.blob(), match?.[1] ?? fallbackName);
}

function saveDownload(url: string, filename: string) {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  saveDownload(url, filename);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
