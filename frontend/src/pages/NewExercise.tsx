import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Badge, Button, ErrorNote, Field, Input, Panel, PanelHeader, Select, cn } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  exerciseStatusLabels,
  formatDateTime,
  statusTone,
} from "../lib/format";
import { ROLE_LABELS } from "../lib/roles";
import type { Authorization, Exercise, Participant } from "../lib/types";

type SceneOption = {
  key: string;
  name: string;
  type: string;
  knowledgeDomain: string;
  depth: string;
  status: string;
  summary: string;
  manifest?: {
    targets?: Array<{ key: string; name: string; network: string; scheme: string; internalPort: number }>;
    compliance?: { prohibitedActions?: string[] };
  };
};

type CreatedResult = {
  exercise: Exercise;
  authorizationCode: string;
  signerName: string;
};

const BASE_PROHIBITED = [
  "禁止攻击授权网段以外的任何资产",
  "禁止使用破坏性、持久化或拒绝服务类载荷",
  "禁止将演练中获取的凭据用于演练之外用途",
  "禁止留存、传播或对外披露演练数据与截图",
];

const ROLE_ORDER = ["trainee", "commander", "observer"] as const;

const TYPE_LABELS: Record<string, string> = {
  REPRO: "漏洞复现",
  CHAIN: "攻击链",
  IR: "应急响应",
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function toLocalInput(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function generateCode(): string {
  const now = new Date();
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const bytes = new Uint8Array(2);
  crypto.getRandomValues(bytes);
  const suffix = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `EX-${date}-${suffix}`;
}

function unique(items: string[]): string[] {
  return Array.from(new Set(items.map((item) => item.trim()).filter(Boolean)));
}

export default function NewExercisePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [scenes, setScenes] = useState<SceneOption[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [participantLoading, setParticipantLoading] = useState(true);
  const [participantError, setParticipantError] = useState<string | null>(null);
  const [sceneKey, setSceneKey] = useState("");
  const [name, setName] = useState("");
  const [startAt, setStartAt] = useState(() => toLocalInput(new Date(Date.now() - 5 * 60_000)));
  const [endAt, setEndAt] = useState(() => toLocalInput(new Date(Date.now() + 3 * 3600_000)));
  const [cidrs, setCidrs] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [signerName, setSignerName] = useState(user?.displayName ?? "");
  const [signerOrg, setSignerOrg] = useState("浩宇软件 安全部");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedResult | null>(null);

  const loadScenes = useCallback(async () => {
    try {
      const sceneData = await api.get<{ scenes: SceneOption[] }>("/api/v1/scenes");
      const published = (sceneData.scenes ?? []).filter(
        (item) => item.status === "published" || item.status === "gray",
      );
      setScenes(published);
      if (!sceneKey && published.length) {
        setSceneKey(published[0].key);
        setCidrs(unique(published[0].manifest?.targets?.map((target) => target.network) ?? []).join(","));
      }
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [sceneKey]);

  // 参与人目录独立加载：接口失败或返回空列表时不阻塞场景与时间窗填写。
  const loadParticipants = useCallback(async () => {
    setParticipantLoading(true);
    setParticipantError(null);
    try {
      const data = await api.get<{ users?: Participant[]; participants?: Participant[] }>("/api/v1/dict/participants");
      const roster = data.users ?? data.participants ?? [];
      setParticipants(
        roster.map((item) => ({
          ...item,
          roleLabel: item.roleLabel ?? ROLE_LABELS[item.role] ?? item.role,
        })),
      );
    } catch (loadError) {
      setParticipants([]);
      setParticipantError(errorMessage(loadError));
    } finally {
      setParticipantLoading(false);
    }
  }, []);

  useEffect(() => {
    loadScenes();
  }, [loadScenes]);

  useEffect(() => {
    loadParticipants();
  }, [loadParticipants]);

  const scene = useMemo(() => scenes.find((item) => item.key === sceneKey) ?? null, [scenes, sceneKey]);

  const sceneCidrs = useMemo(() => {
    const networks = scene?.manifest?.targets?.map((target) => target.network) ?? [];
    return unique(networks);
  }, [scene]);

  const prohibited = useMemo(() => {
    const declared = scene?.manifest?.compliance?.prohibitedActions ?? [];
    return declared.length ? unique(declared) : BASE_PROHIBITED;
  }, [scene]);

  // 参与人过滤：用户名、姓名与角色名均可命中；创建人自动加入，不重复出现在候选列表。
  const participantGroups = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    const groups = new Map<string, { role: string; label: string; users: Participant[] }>();
    participants.forEach((item) => {
      if (item.username === user?.username) return;
      const fields = [item.username, item.displayName, item.roleLabel];
      if (keyword && !fields.some((field) => String(field ?? "").toLowerCase().includes(keyword))) return;
      const group = groups.get(item.role) ?? {
        role: item.role,
        label: item.roleLabel ?? ROLE_LABELS[item.role] ?? item.role,
        users: [],
      };
      group.users.push(item);
      groups.set(item.role, group);
    });
    const orderOf = (role: string) => {
      const index = (ROLE_ORDER as readonly string[]).indexOf(role);
      return index === -1 ? ROLE_ORDER.length : index;
    };
    return [...groups.values()].sort((left, right) => orderOf(left.role) - orderOf(right.role));
  }, [participants, search, user]);

  function onSceneChange(value: string) {
    setSceneKey(value);
    const next = scenes.find((item) => item.key === value);
    const networks = unique(next?.manifest?.targets?.map((target) => target.network) ?? []);
    setCidrs(networks.join(","));
  }

  function toggleParticipant(username: string) {
    setSelected((previous) =>
      previous.includes(username) ? previous.filter((item) => item !== username) : [...previous, username],
    );
  }

  async function submit() {
    setError(null);
    setNotice(null);
    if (!sceneKey) return setError("请选择已上架场景");
    if (!scene) return setError("请选择已上架场景");
    // 未声明靶标的场景无法通过开局预检，禁止在此创建演练。
    if (!(scene.manifest?.targets?.length ?? 0)) return setError("该场景未声明靶标，无法开局");
    if (name.trim().length < 2) return setError("演练名称至少 2 个字");
    const start = new Date(startAt);
    const end = new Date(endAt);
    if (!(end > start)) return setError("结束时间必须晚于开始时间");
    if (end.getTime() <= Date.now()) return setError("结束时间必须晚于当前时间");
    if (end.getTime() - start.getTime() > 30 * 86400_000) return setError("单个演练时间窗不得超过 30 天");
    if (!selected.length) return setError("至少选择一名参与人");
    const targetCidrs = unique(cidrs.split(/[,，\s]+/));
    if (!targetCidrs.length) return setError("至少填写一个授权网段");
    if (!targetCidrs.every((item) => item.includes("/"))) return setError("授权网段需使用 CIDR 格式，例如 10.60.10.0/24");
    if (!confirmed) return setError("请确认禁止行为与授权声明");
    if (!signerName.trim() || !signerOrg.trim()) return setError("请填写签署人姓名与单位");

    setBusy(true);
    let authorizationId = "";
    let authorizationCode = "";
    try {
      const authzData = await api.post<{ authorization: Authorization }>("/api/v1/authorizations", {
        title: `${name.trim()} · ${scene?.name ?? sceneKey} 授权书`,
        targetCidrs,
        windowStart: start.toISOString(),
        windowEnd: end.toISOString(),
        participants: selected,
        prohibitedActions: prohibited,
      });
      authorizationId = authzData.authorization.id;
      authorizationCode = authzData.authorization.code;
      await api.post(`/api/v1/authorizations/${authorizationId}/sign`, {
        signerName: signerName.trim(),
        signerOrg: signerOrg.trim(),
        confirmed: true,
      });
      const exerciseData = await api.post<{ exercise: Exercise }>("/api/v1/exercises", {
        code: generateCode(),
        name: name.trim(),
        sceneKey,
        authorizationId,
        startAt: start.toISOString(),
        endAt: end.toISOString(),
      });
      setCreated({ exercise: exerciseData.exercise, authorizationCode, signerName: signerName.trim() });
      setNotice("演练与授权书已创建，可直接激活并开局");
    } catch (submitError) {
      setError(
        authorizationId
          ? `授权书 ${authorizationCode} 已生成，但演练创建未完成：${errorMessage(submitError)}`
          : errorMessage(submitError),
      );
    } finally {
      setBusy(false);
    }
  }

  async function activateAndLaunch() {
    if (!created) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      let exercise = created.exercise;
      if (exercise.status !== "active") {
        const activated = await api.post<{ exercise: Exercise }>(`/api/v1/exercises/${exercise.id}/activate`);
        exercise = activated.exercise;
        setCreated({ ...created, exercise });
        setNotice("演练已激活，正在创建实例");
      }
      const instanceData = await api.post<{ instance: { id: string } }>("/api/v1/instances", {
        exerciseId: exercise.id,
        sceneKey: exercise.sceneKey ?? sceneKey,
      });
      navigate(`/workbench/${instanceData.instance.id}`);
    } catch (launchError) {
      setError(errorMessage(launchError));
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <div className="page-enter stagger mx-auto max-w-4xl space-y-5">
        <div className="flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.2em] text-mist-600">
          <Link to="/console" className="transition-colors hover:text-cyber-300">← 返回演练大厅</Link>
          <span className="h-3 w-px bg-line-strong" />
          <span>exercise created</span>
        </div>

        <Panel>
          <PanelHeader title="演练已创建" description="授权书已签署，参与人、时间窗与授权网段已绑定，可直接激活并开局。" />
          <div className="space-y-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
              <div>
                <p className="text-xl font-semibold tracking-wide text-mist-100">{created.exercise.name}</p>
                <p className="mt-1 font-mono text-[12px] text-mist-600">{created.exercise.code} · {created.authorizationCode}</p>
              </div>
              <Badge tone={statusTone(created.exercise.status)}>
                {exerciseStatusLabels[created.exercise.status] ?? created.exercise.status}
              </Badge>
            </div>

            <dl className="grid gap-3 sm:grid-cols-2">
              {[
                ["场景", scene?.name ?? created.exercise.sceneKey ?? "—"],
                ["时间窗", `${formatDateTime(created.exercise.startAt)} → ${formatDateTime(created.exercise.endAt)}`],
                ["参与人", selected.join(", ") || "—"],
                ["授权网段", cidrs],
                ["签署人", `${created.signerName} · ${signerOrg}`],
                ["授权书", created.authorizationCode],
              ].map(([label, value]) => (
                <div key={label} className="border border-line bg-[#101013]/50 p-3">
                  <dt className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">{label}</dt>
                  <dd className="mt-1 text-[13px] leading-7 text-mist-300">{value}</dd>
                </div>
              ))}
            </dl>

            {error ? <ErrorNote>{error}</ErrorNote> : null}
            {notice ? (
              <div className="border border-jade-400/30 bg-jade-400/10 px-3 py-2 text-[12.5px] text-jade-400">{notice}</div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={activateAndLaunch}>
                {created.exercise.status === "active" ? "立即开局" : "激活并立即开局"}
              </Button>
              <Link
                to={`/exercises/${created.exercise.id}`}
                className="inline-flex items-center border border-line-strong px-4 py-2 font-mono text-[12px] uppercase tracking-[0.1em] text-mist-300 transition-colors hover:border-cyber-400/50 hover:text-cyber-300"
              >
                查看演练详情
              </Link>
              <Link
                to="/console"
                className="inline-flex items-center px-4 py-2 font-mono text-[12px] uppercase tracking-[0.1em] text-mist-500 transition-colors hover:text-mist-100"
              >
                返回演练大厅
              </Link>
            </div>
            <p className="text-[12px] leading-7 text-mist-600">
              激活要求当前时间落在授权时间窗内；若开始时间设在未来，可稍后回到演练详情激活。开局会创建实例并进入工作台，实例到期或演练结束自动销毁。
            </p>
          </div>
        </Panel>
      </div>
    );
  }

  return (
    <div className="page-enter stagger space-y-5">
      <header className="border-b border-line pb-5">
        <div className="flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.2em] text-mist-600">
          <Link to="/console" className="transition-colors hover:text-cyber-300">← 返回演练大厅</Link>
          <span className="h-3 w-px bg-line-strong" />
          <span>new exercise / 新建演练</span>
        </div>
        <h1 className="title-gradient mt-3 text-[clamp(1.8rem,3.2vw,2.6rem)] font-bold tracking-[0.02em]">新建演练</h1>
        <p className="mt-1.5 text-[13px] leading-7 text-mist-500">
          选择已上架场景，填写时间窗与参与人，授权网段按场景自动带出；提交时同步生成并签署授权书，随后可直接激活开局。
        </p>
      </header>

      {error ? <ErrorNote>{error}</ErrorNote> : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <Panel>
            <PanelHeader title="01 / 场景与名称" description="仅列出已上架与灰度中的场景；演练创建后绑定该场景，开局不可更换。" />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <Field label="已上架场景">
                <Select value={sceneKey} onChange={(event) => onSceneChange(event.target.value)}>
                  {scenes.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.name}（{item.depth}）
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="演练名称" hint="用于列表、授权书与复盘归档">
                <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：Q1 Web 入口攻防演练" />
              </Field>
              {scene ? (
                <div className="sm:col-span-2 border border-line bg-[#101013]/60 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="cyan">{TYPE_LABELS[scene.type] ?? scene.type}</Badge>
                    <span className="font-mono text-[11px] text-mist-600">{scene.key} · {scene.depth}</span>
                  </div>
                  <p className="mt-2 text-[13px] leading-7 text-mist-400">{scene.summary}</p>
                  {scene.manifest?.targets?.length ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {scene.manifest.targets.map((target) => (
                        <span key={target.key} className="border border-line px-2 py-1 font-mono text-[10px] text-mist-500">
                          {target.key} · {target.network} · {target.scheme}:{target.internalPort}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="02 / 时间窗与参与人" description="时间窗须落在授权书范围内且不超过 30 天；创建人自动加入参与人。" />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <Field label="开始时间">
                <Input type="datetime-local" value={startAt} onChange={(event) => setStartAt(event.target.value)} />
              </Field>
              <Field label="结束时间">
                <Input type="datetime-local" value={endAt} onChange={(event) => setEndAt(event.target.value)} />
              </Field>
              <div className="sm:col-span-2">
                <Field label="参与人" hint={`已选择 ${selected.length} 人；创建人 ${user?.displayName ?? ""} 自动加入`}>
                  <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索用户名或姓名" />
                </Field>
                <div className="mt-2 max-h-64 overflow-y-auto border border-line">
                  {participantGroups.map((group) => (
                    <div key={group.role}>
                      <p className="sticky top-0 border-b border-line bg-[#0f0f12] px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">
                        {group.label}
                      </p>
                      {group.users.map((item) => {
                        const checked = selected.includes(item.username);
                        return (
                          <label
                            key={item.id}
                            className={cn(
                              "flex cursor-pointer items-center gap-3 border-b border-line/60 px-3 py-2.5 last:border-0 transition-colors",
                              checked ? "bg-cyber-500/[0.07]" : "hover:bg-[#101013]/70",
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleParticipant(item.username)}
                              className="h-3.5 w-3.5 accent-[#b02536]"
                            />
                            <span className="text-[13px] text-mist-200">{item.displayName}</span>
                            <span className="font-mono text-[11px] text-mist-600">@{item.username}</span>
                            <span className="ml-auto font-mono text-[10px] text-mist-600">{item.roleLabel}</span>
                          </label>
                        );
                      })}
                    </div>
                  ))}
                  {participantGroups.length === 0 ? (
                    <p className="px-3 py-4 text-[12px] text-mist-600">没有匹配的启用账户</p>
                  ) : null}
                </div>
              </div>
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="03 / 授权网段与禁止行为" description="网段按场景靶标自动带出，可按实际授权范围微调；缩小网段会导致开局校验失败。" />
            <div className="space-y-4 p-5">
              <Field label="授权目标网段（CIDR，逗号分隔）" hint={sceneCidrs.length ? `场景默认：${sceneCidrs.join(", ")}` : "该场景未声明靶标网段，请手动填写"}>
                <Input value={cidrs} onChange={(event) => setCidrs(event.target.value)} placeholder="10.60.10.0/24" />
              </Field>
              <div>
                <p className="mb-2 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">禁止行为清单（随授权书签署）</p>
                <ul className="space-y-1.5 border border-line bg-[#101013]/50 p-3">
                  {prohibited.map((item) => (
                    <li key={item} className="flex gap-2 text-[12.5px] leading-6 text-mist-400">
                      <span className="mt-2.5 h-1 w-1 shrink-0 bg-cyber-400/70" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
              <label className="flex cursor-pointer items-start gap-3 border border-jade-400/30 bg-jade-400/[0.06] p-3">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                  className="mt-1 h-3.5 w-3.5 accent-[#d8a92a]"
                />
                <span className="text-[12.5px] leading-7 text-mist-300">
                  本人已获得授权方书面批准，确认以上时间窗、参与人、目标网段与禁止行为，并承诺全程仅在授权范围内作业。
                </span>
              </label>
            </div>
          </Panel>
        </div>

        <aside className="space-y-5 lg:sticky lg:top-5 lg:self-start">
          <Panel>
            <PanelHeader title="签署与创建" description="提交后依次生成授权书、完成签署并创建演练。" />
            <div className="space-y-4 p-5">
              <Field label="签署人姓名">
                <Input value={signerName} onChange={(event) => setSignerName(event.target.value)} />
              </Field>
              <Field label="签署人单位">
                <Input value={signerOrg} onChange={(event) => setSignerOrg(event.target.value)} />
              </Field>
              <dl className="space-y-2 border-t border-line pt-3 text-[12.5px]">
                {[
                  ["场景", scene?.name ?? "未选择"],
                  ["演练名称", name.trim() || "未填写"],
                  ["参与人", selected.length ? `${selected.length} 人` : "未选择"],
                  ["授权网段", unique(cidrs.split(/[,，\s]+/)).join(", ") || "未填写"],
                ].map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-4">
                    <dt className="text-mist-600">{label}</dt>
                    <dd className="text-right text-mist-300">{value}</dd>
                  </div>
                ))}
              </dl>
              <Button className="w-full" disabled={busy} onClick={submit}>
                {busy ? "正在生成授权与演练…" : "签署并创建演练"}
              </Button>
              <p className="text-[11.5px] leading-6 text-mist-600">
                未勾选确认或缺少必填项时无法提交。授权书不可续期，到期后演练实例将被强制销毁。
              </p>
            </div>
          </Panel>
        </aside>
      </div>
    </div>
  );
}
