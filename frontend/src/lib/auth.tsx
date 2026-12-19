import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, clearSession, loadSession, saveSession, type Session } from "./api";

export type Role = "trainee" | "commander" | "auditor" | "admin" | "observer";

export type User = {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  roleLabel: string;
  status: string;
  lastLoginAt?: string;
};

type LoginResponse = {
  token: Session;
  user: User;
  grants: string[];
};

type AuthState = {
  user: User | null;
  grants: string[];
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (permission: string) => boolean;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [grants, setGrants] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function restore() {
      if (!loadSession()) {
        setLoading(false);
        return;
      }
      try {
        const data = await api.get<{ user: User; grants: string[] }>("/api/v1/auth/me");
        if (!cancelled) {
          setUser(data.user);
          setGrants(data.grants ?? []);
        }
      } catch {
        clearSession();
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    restore();
    const onExpired = () => {
      setUser(null);
      setGrants([]);
    };
    window.addEventListener("hysl:session-expired", onExpired);
    return () => {
      cancelled = true;
      window.removeEventListener("hysl:session-expired", onExpired);
    };
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const data = await api.post<LoginResponse>("/api/v1/auth/login", { username, password });
    saveSession(data.token);
    setUser(data.user);
    setGrants(data.grants ?? []);
  }, []);

  const logout = useCallback(async () => {
    const session = loadSession();
    try {
      if (session) {
        await api.post("/api/v1/auth/logout", { refreshToken: session.refreshToken });
      }
    } catch {
      // 登出失败不阻塞本地清理
    } finally {
      clearSession();
      setUser(null);
      setGrants([]);
    }
  }, []);

  const can = useCallback((permission: string) => grants.includes(permission), [grants]);

  const value = useMemo<AuthState>(
    () => ({ user, grants, loading, login, logout, can }),
    [user, grants, loading, login, logout, can],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth 必须在 AuthProvider 内使用");
  return context;
}
