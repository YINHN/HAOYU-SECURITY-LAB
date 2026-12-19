// 统一 API 客户端：信封解包、访问令牌注入、刷新令牌轮换。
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

let refreshing: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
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
  const headers: Record<string, string> = {};
  if (!options.form && options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const session = loadSession();
  if (session && !options.skipAuth) {
    headers.Authorization = `Bearer ${session.accessToken}`;
  }

  const response = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    body: options.form ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
    signal: options.signal,
  });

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
    const code = payload?.code ?? `HTTP-${response.status}`;
    const message = payload?.message ?? `请求失败（HTTP ${response.status}）`;
    throw new ApiError(code, message, response.status, payload?.details);
  }
  return (payload?.data ?? ({} as T)) as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body }),
  postForm: <T>(path: string, form: FormData) => request<T>(path, { method: "POST", form }),
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "未知错误";
}

// downloadFile 携带访问令牌下载归档文件（HTML/PDF），401 时先尝试刷新令牌。
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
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

  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = match?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
