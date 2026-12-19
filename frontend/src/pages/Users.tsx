import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Empty, Field, Input, Modal, Panel, PanelHeader, Select, Stat, cn } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDateTime, relativeTime } from "../lib/format";
import { ROLE_DUTIES, ROLE_LABELS, ROLE_ORDER } from "../lib/roles";
import { useToast } from "../lib/toast";
import type { Role, User } from "../lib/types";

type UserRow = User;

const statusLabels: Record<string, string> = { active: "启用中", disabled: "已禁用", locked: "已锁定" };

function statusTone(status: string): "jade" | "rose" | "amber" | "neutral" {
  if (status === "active") return "jade";
  if (status === "disabled") return "rose";
  if (status === "locked") return "amber";
  return "neutral";
}

function roleTone(role: Role): "cyan" | "jade" | "amber" | "rose" | "neutral" {
  if (role === "admin") return "amber";
  if (role === "commander") return "cyan";
  if (role === "trainee") return "jade";
  return "neutral";
}

// 生成 16 位初始口令，避开易混淆字符；仅在创建 / 重置后展示一次。
function generatePassword(length = 16): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join("");
}

export default function UsersPage() {
  const { user: currentUser, can } = useAuth();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createDisplay, setCreateDisplay] = useState("");
  const [createRole, setCreateRole] = useState<Role>("trainee");
  const [createPassword, setCreatePassword] = useState("");
  const [createErrors, setCreateErrors] = useState<Record<string, string | undefined>>({});
  const [created, setCreated] = useState<{ username: string; password: string } | null>(null);

  const [roleTarget, setRoleTarget] = useState<UserRow | null>(null);
  const [roleDraft, setRoleDraft] = useState<Role>("trainee");

  const [passwordTarget, setPasswordTarget] = useState<UserRow | null>(null);
  const [passwordDraft, setPasswordDraft] = useState("");
  const [passwordResult, setPasswordResult] = useState<{ username: string; password: string } | null>(null);

  const [statusTarget, setStatusTarget] = useState<UserRow | null>(null);

  const load = useCallback(async () => {
    if (!can("user:manage")) return;
    setLoading(true);
    try {
      const data = await api.get<{ users: UserRow[]; total: number }>("/api/v1/users");
      setUsers(data.users ?? []);
      setError(null);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [can]);

  useEffect(() => {
    load();
  }, [load]);

  // 全局成功 / 失败统一走顶部 toast，弹窗内只保留字段级错误。
  useEffect(() => {
    if (!error) return;
    toast.error(error);
    setError(null);
  }, [error, toast]);

  useEffect(() => {
    if (!notice) return;
    toast.success(notice);
    setNotice(null);
  }, [notice, toast]);

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return users.filter((item) => {
      if (roleFilter !== "ALL" && item.role !== roleFilter) return false;
      if (statusFilter !== "ALL" && item.status !== statusFilter) return false;
      if (!keyword) return true;
      return item.username.toLowerCase().includes(keyword) || item.displayName.toLowerCase().includes(keyword);
    });
  }, [users, search, roleFilter, statusFilter]);

  const counts = useMemo(
    () => ({
      total: users.length,
      active: users.filter((item) => item.status === "active").length,
      disabled: users.filter((item) => item.status === "disabled").length,
      admins: users.filter((item) => item.role === "admin").length,
    }),
    [users],
  );

  function copyCredential(text: string) {
    navigator.clipboard?.writeText(text);
    setNotice("已复制到剪贴板");
  }

  function openCreate() {
    setCreateOpen(true);
    setCreated(null);
    setCreateName("");
    setCreateDisplay("");
    setCreateRole("trainee");
    setCreatePassword(generatePassword());
    setCreateErrors({});
    setError(null);
    setNotice(null);
  }

  function closeCreate() {
    setCreateOpen(false);
    setCreated(null);
    setCreatePassword("");
    setCreateErrors({});
  }

  async function submitCreate() {
    const username = createName.trim().toLowerCase();
    const errors: Record<string, string | undefined> = {};
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
      errors.username = "需为 3–32 位小写字母、数字或 . _ -，且以字母数字开头";
    }
    if (!createDisplay.trim()) errors.display = "请填写姓名";
    if (createPassword.length < 10) errors.password = "初始口令至少 10 位";
    setCreateErrors(errors);
    if (Object.values(errors).some(Boolean)) {
      const first = ["username", "display", "password"].find((key) => errors[key]);
      if (first) {
        const element = document.getElementById(`create-${first}`);
        element?.scrollIntoView({ behavior: "smooth", block: "center" });
        window.setTimeout(() => element?.focus({ preventScroll: true }), 200);
      }
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      // 后端创建成功时直接返回扁平的用户视图；仅自动生成口令时才带 password。
      const data = await api.post<UserRow & { generated?: boolean; password?: string }>("/api/v1/users", {
        username,
        displayName: createDisplay.trim(),
        role: createRole,
        password: createPassword,
      });
      setCreated({ username: data.username, password: data.password ?? createPassword });
      await load();
    } catch (createError) {
      setError(errorMessage(createError));
    } finally {
      setBusy(false);
    }
  }

  async function submitRole() {
    if (!roleTarget) return;
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/v1/users/${roleTarget.id}/role`, { role: roleDraft });
      setNotice(`已将 ${roleTarget.displayName} 的角色调整为${ROLE_LABELS[roleDraft]}`);
      setRoleTarget(null);
      await load();
    } catch (roleError) {
      setError(errorMessage(roleError));
    } finally {
      setBusy(false);
    }
  }

  async function submitPassword() {
    if (!passwordTarget) return;
    setBusy(true);
    setError(null);
    try {
      const password = passwordDraft || generatePassword();
      await api.post(`/api/v1/users/${passwordTarget.id}/password`, { password });
      setPasswordResult({ username: passwordTarget.username, password });
      setPasswordDraft("");
      await load();
    } catch (passwordError) {
      setError(errorMessage(passwordError));
    } finally {
      setBusy(false);
    }
  }

  async function submitStatus() {
    if (!statusTarget) return;
    setBusy(true);
    setError(null);
    const next = statusTarget.status === "active" ? "disabled" : "active";
    try {
      await api.patch(`/api/v1/users/${statusTarget.id}/status`, { status: next });
      setNotice(next === "disabled" ? `已禁用 ${statusTarget.displayName} 的账号` : `已启用 ${statusTarget.displayName} 的账号`);
      setStatusTarget(null);
      await load();
    } catch (statusError) {
      setError(errorMessage(statusError));
    } finally {
      setBusy(false);
    }
  }

  if (!can("user:manage")) {
    return (
      <div className="page-enter grid min-h-[40vh] place-items-center">
        <Empty title="当前角色无用户管理权限" description="用户管理仅对靶场管理员开放，越权访问会被记录到审计日志。" />
      </div>
    );
  }

  return (
    <div className="page-enter stagger space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div className="animate-rise">
          <div className="flex items-center gap-3">
            <span className="h-px w-10 bg-cyber-400/70" />
            <p className="hud-kicker">system administration / identity &amp; access</p>
          </div>
          <h1 className="title-gradient mt-3 text-[clamp(1.8rem,3.2vw,2.6rem)] font-bold tracking-[0.02em]">用户管理</h1>
          <p className="mt-1.5 font-mono text-[12px] tracking-[0.08em] text-mist-600">
            {currentUser?.displayName} · {currentUser?.roleLabel} · 账号创建、角色调整与状态变更全部写入审计
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" disabled={loading} onClick={load}>
            {loading ? "刷新中…" : "刷新"}
          </Button>
          <Button onClick={openCreate}>创建账户</Button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="账户总数" value={counts.total} hint="全部角色" />
        <Stat label="启用中" value={counts.active} hint="可正常登录" tone="jade" />
        <Stat label="已禁用" value={counts.disabled} hint="登录会被拒绝" tone="rose" />
        <Stat label="管理员" value={counts.admins} hint="至少保留一名启用中" tone="amber" />
      </div>

      <Panel>
        <PanelHeader
          title="账户列表"
          description="按用户名或姓名搜索，按角色与状态筛选；禁用不会删除账号，历史审计记录仍然保留。"
          actions={
            <span className="font-mono text-[11px] tracking-wide text-mist-600">
              {filtered.length} / {users.length}
            </span>
          }
        />
        <div className="grid gap-3 border-b border-line p-5 md:grid-cols-[1.4fr_1fr_1fr_auto]">
          <Field label="搜索">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="用户名或姓名"
            />
          </Field>
          <Field label="角色">
            <Select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}>
              <option value="ALL">全部角色</option>
              {ROLE_ORDER.map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABELS[role]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="状态">
            <Select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="ALL">全部状态</option>
              <option value="active">启用中</option>
              <option value="disabled">已禁用</option>
            </Select>
          </Field>
          <div className="flex items-end">
            <Button
              variant="ghost"
              onClick={() => {
                setSearch("");
                setRoleFilter("ALL");
                setStatusFilter("ALL");
              }}
            >
              重置筛选
            </Button>
          </div>
        </div>

        {filtered.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-[#0f0f12]/80 font-mono text-[11px] uppercase tracking-[0.16em] text-mist-600">
                  <th className="px-5 py-2.5 font-normal">账户</th>
                  <th className="px-4 py-2.5 font-normal">角色</th>
                  <th className="px-4 py-2.5 font-normal">状态</th>
                  <th className="px-4 py-2.5 font-normal">最近登录</th>
                  <th className="px-5 py-2.5 text-right font-normal">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => {
                  const isSelf = item.id === currentUser?.id || item.username === currentUser?.username;
                  return (
                    <tr key={item.id} className="border-b border-line transition-colors last:border-0 hover:bg-[#101013]/60">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2">
                          <p className="text-[13.5px] font-medium text-mist-100">{item.displayName}</p>
                          {isSelf ? (
                            <span className="border border-cyber-400/35 bg-cyber-500/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-cyber-300">
                              本人
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] tracking-wide text-mist-600">@{item.username}</p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={roleTone(item.role)}>{item.roleLabel || ROLE_LABELS[item.role]}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={statusTone(item.status)}>{statusLabels[item.status] ?? item.status}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        {item.lastLoginAt ? (
                          <div>
                            <p className="text-[12.5px] text-mist-400">{relativeTime(item.lastLoginAt)}</p>
                            <p className="mt-0.5 font-mono text-[10px] text-mist-600">{formatDateTime(item.lastLoginAt)}</p>
                          </div>
                        ) : (
                          <span className="font-mono text-[11px] text-mist-600">从未登录</span>
                        )}
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isSelf}
                            title={isSelf ? "不能修改当前登录账号的角色" : undefined}
                            onClick={() => {
                              setRoleTarget(item);
                              setRoleDraft(item.role);
                              setError(null);
                            }}
                          >
                            修改角色
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setPasswordTarget(item);
                              setPasswordDraft(generatePassword());
                              setPasswordResult(null);
                              setError(null);
                            }}
                          >
                            重置密码
                          </Button>
                          <Button
                            size="sm"
                            variant={item.status === "active" ? "danger" : "primary"}
                            disabled={isSelf && item.status === "active"}
                            title={isSelf ? "不能禁用当前登录账号" : undefined}
                            onClick={() => {
                              setStatusTarget(item);
                              setError(null);
                            }}
                          >
                            {item.status === "active" ? "禁用" : "启用"}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-5">
            <Empty
              title={users.length === 0 ? "暂无账户数据" : "没有符合条件的账户"}
              description={users.length === 0 ? "创建第一个账户，或用管理员账号登录后刷新。" : "调整搜索关键词、角色或状态筛选后重试。"}
            />
          </div>
        )}
      </Panel>

      <div className="grid gap-3 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="hud-panel p-5">
          <p className="hud-kicker">role duties</p>
          <h2 className="mt-2 text-sm font-semibold tracking-wide text-mist-100">角色职责与权限边界</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {ROLE_ORDER.map((role) => (
              <div key={role} className="border border-line bg-[#101013]/60 px-3 py-2">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] text-mist-200">{ROLE_LABELS[role]}</span>
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-mist-600">{role}</span>
                </div>
                <p className="mt-1 text-[12px] leading-6 text-mist-500">{ROLE_DUTIES[role]}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="hud-panel p-5">
          <p className="hud-kicker">credential policy</p>
          <h2 className="mt-2 text-sm font-semibold tracking-wide text-mist-100">口令与账号策略</h2>
          <ul className="mt-3 space-y-2 text-[12.5px] leading-7 text-mist-500">
            <li>· 初始口令至少 10 位，创建与重置后仅展示一次，平台不保存明文。</li>
            <li>· 禁用账号会立即拒绝登录，但保留实例、评分与审计记录。</li>
            <li>· 不能修改或禁用当前登录账号，避免把自己锁在系统外。</li>
            <li>· 至少保留一名启用中的管理员，避免权限真空。</li>
            <li>· 所有账号变更写入审计日志，哈希链只追加不可修改。</li>
          </ul>
        </div>
      </div>

      {createOpen ? (
        <Modal
          title={created ? "账户已创建" : "创建账户"}
          description={created ? "初始口令只在此处展示一次，关闭后无法再次查看。" : "用户名用于登录，姓名用于工单与审计展示；创建后口令仅展示一次。"}
          onClose={closeCreate}
          width="max-w-lg"
          dirty={Boolean(created) || createName.trim().length > 0 || createDisplay.trim().length > 0 || createRole !== "trainee"}
          confirmMessage={created ? "初始口令仅展示一次，确认已妥善保存并关闭？" : "账户信息尚未创建，关闭后将丢失，确定关闭？"}
        >
          {created ? (
            <div className="space-y-3">
              <div className="border border-jade-400/30 bg-jade-400/[0.08] px-4 py-3">
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-jade-400">credentials / 仅展示一次</p>
                <div className="mt-3 space-y-2">
                  <div className="flex items-center justify-between gap-3 border border-line bg-[#0b0b0d] px-3 py-2">
                    <span className="font-mono text-[11px] text-mist-600">用户名</span>
                    <span className="font-mono text-[13px] text-mist-100">{created.username}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 border border-line bg-[#0b0b0d] px-3 py-2">
                    <span className="font-mono text-[11px] text-mist-600">初始口令</span>
                    <span className="break-all font-mono text-[13px] text-cyber-300">{created.password}</span>
                  </div>
                </div>
              </div>
              <p className="text-[12px] leading-7 text-mist-500">
                请通过安全渠道把凭据交给本人，并要求首次登录后立即修改口令。关闭弹窗后平台不再展示该口令。
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => copyCredential(`用户名：${created.username}\n初始口令：${created.password}`)}>
                  复制凭据
                </Button>
                <Button size="sm" variant="ghost" onClick={closeCreate}>
                  我已保存，关闭
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <Field label="用户名" hint="3–32 位小写字母、数字或 . _ -，创建后不可修改。">
                <Input
                  id="create-username"
                  value={createName}
                  onChange={(event) => {
                    setCreateName(event.target.value);
                    setCreateErrors((previous) => ({ ...previous, username: undefined }));
                  }}
                  placeholder="如 trainee3"
                  autoComplete="off"
                />
                {createErrors.username ? <p className="text-[12px] leading-6 text-rose-400">{createErrors.username}</p> : null}
              </Field>
              <Field label="姓名" hint="用于审计日志、授权参与人与评分排行展示。">
                <Input
                  id="create-display"
                  value={createDisplay}
                  onChange={(event) => {
                    setCreateDisplay(event.target.value);
                    setCreateErrors((previous) => ({ ...previous, display: undefined }));
                  }}
                  placeholder="如 周野"
                />
                {createErrors.display ? <p className="text-[12px] leading-6 text-rose-400">{createErrors.display}</p> : null}
              </Field>
              <Field label="角色" hint={ROLE_DUTIES[createRole]}>
                <Select value={createRole} onChange={(event) => setCreateRole(event.target.value as Role)}>
                  {ROLE_ORDER.map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABELS[role]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="初始口令" hint="至少 10 位；创建后仅展示一次。">
                <div className="flex gap-2">
                  <Input
                    id="create-password"
                    className="flex-1"
                    value={createPassword}
                    onChange={(event) => {
                      setCreatePassword(event.target.value);
                      setCreateErrors((previous) => ({ ...previous, password: undefined }));
                    }}
                    autoComplete="new-password"
                  />
                  <Button size="sm" variant="ghost" onClick={() => setCreatePassword(generatePassword())}>
                    随机生成
                  </Button>
                </div>
                {createErrors.password ? <p className="text-[12px] leading-6 text-rose-400">{createErrors.password}</p> : null}
              </Field>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button disabled={busy} onClick={submitCreate}>
                  {busy ? "创建中…" : "创建账户"}
                </Button>
                <Button variant="ghost" onClick={closeCreate}>
                  取消
                </Button>
              </div>
            </div>
          )}
        </Modal>
      ) : null}

      {roleTarget ? (
        <Modal
          title={`修改角色 · ${roleTarget.displayName}`}
          description="角色决定菜单、路由与接口权限；变更立即生效并写入审计。"
          onClose={() => setRoleTarget(null)}
          width="max-w-md"
          dirty={roleDraft !== roleTarget.role}
          confirmMessage="角色修改尚未保存，关闭后将丢失，确定关闭？"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between border border-line bg-[#101013]/70 px-3 py-2">
              <span className="font-mono text-[11px] text-mist-600">当前角色</span>
              <Badge tone={roleTone(roleTarget.role)}>{roleTarget.roleLabel || ROLE_LABELS[roleTarget.role]}</Badge>
            </div>
            <Field label="新角色" hint={ROLE_DUTIES[roleDraft]}>
              <Select value={roleDraft} onChange={(event) => setRoleDraft(event.target.value as Role)}>
                {ROLE_ORDER.map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABELS[role]}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || roleDraft === roleTarget.role} onClick={submitRole}>
                {busy ? "保存中…" : "保存角色"}
              </Button>
              <Button variant="ghost" onClick={() => setRoleTarget(null)}>
                取消
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}

      {passwordTarget ? (
        <Modal
          title={passwordResult ? "口令已重置" : `重置密码 · ${passwordTarget.displayName}`}
          description={passwordResult ? "新口令只在此处展示一次，关闭后无法再次查看。" : "重置会立即覆盖旧口令，请通过安全渠道交给本人。"}
          onClose={() => {
            setPasswordTarget(null);
            setPasswordResult(null);
          }}
          width="max-w-md"
          dirty={Boolean(passwordResult) || passwordDraft.length > 0}
          confirmMessage="口令仅在本次弹窗展示，关闭后无法再次查看，确定关闭？"
        >
          {passwordResult ? (
            <div className="space-y-3">
              <div className="border border-jade-400/30 bg-jade-400/[0.08] px-4 py-3">
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-jade-400">new password / 仅展示一次</p>
                <div className="mt-3 space-y-2">
                  <div className="flex items-center justify-between gap-3 border border-line bg-[#0b0b0d] px-3 py-2">
                    <span className="font-mono text-[11px] text-mist-600">用户名</span>
                    <span className="font-mono text-[13px] text-mist-100">{passwordResult.username}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 border border-line bg-[#0b0b0d] px-3 py-2">
                    <span className="font-mono text-[11px] text-mist-600">新口令</span>
                    <span className="break-all font-mono text-[13px] text-cyber-300">{passwordResult.password}</span>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => copyCredential(`用户名：${passwordResult.username}\n新口令：${passwordResult.password}`)}>
                  复制凭据
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setPasswordTarget(null);
                    setPasswordResult(null);
                  }}
                >
                  我已保存，关闭
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <Field label="新口令" hint="至少 10 位；留空直接提交将使用随机生成的口令。">
                <div className="flex gap-2">
                  <Input
                    className="flex-1"
                    value={passwordDraft}
                    onChange={(event) => setPasswordDraft(event.target.value)}
                    autoComplete="new-password"
                  />
                  <Button size="sm" variant="ghost" onClick={() => setPasswordDraft(generatePassword())}>
                    随机生成
                  </Button>
                </div>
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy || (passwordDraft.length > 0 && passwordDraft.length < 10)} onClick={submitPassword}>
                  {busy ? "重置中…" : "确认重置"}
                </Button>
                <Button variant="ghost" onClick={() => setPasswordTarget(null)}>
                  取消
                </Button>
              </div>
            </div>
          )}
        </Modal>
      ) : null}

      {statusTarget ? (
        <Modal
          title={statusTarget.status === "active" ? `禁用账户 · ${statusTarget.displayName}` : `启用账户 · ${statusTarget.displayName}`}
          description={
            statusTarget.status === "active"
              ? "禁用后该账号将无法登录，但实例、评分与审计记录会保留。"
              : "启用后该账号可再次登录，并按当前角色恢复权限。"
          }
          onClose={() => setStatusTarget(null)}
          width="max-w-md"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between border border-line bg-[#101013]/70 px-3 py-2">
              <span className="font-mono text-[11px] text-mist-600">账户</span>
              <span className="font-mono text-[12px] text-mist-200">@{statusTarget.username}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant={statusTarget.status === "active" ? "danger" : "primary"}
                disabled={busy}
                onClick={submitStatus}
              >
                {busy ? "处理中…" : statusTarget.status === "active" ? "确认禁用" : "确认启用"}
              </Button>
              <Button variant="ghost" onClick={() => setStatusTarget(null)}>
                取消
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}

      <p className={cn("font-mono text-[11px] leading-7 tracking-wide text-mist-600")}>
        接口说明：角色与状态变更走 PATCH 接口；仅当后端完全不可达且显式开启 mock 降级时，才由本地适配层接管。
      </p>
    </div>
  );
}
