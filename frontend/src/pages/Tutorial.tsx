import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BRAND, PLATFORM_VERSION } from "../lib/brand";
import { DOMAINS } from "../lib/domains";
import { DEPTH_DETAILS, SCENE_TYPES, TUTORIAL_STEPS, markGuideSeen, type TutorialStep } from "../lib/portalContent";
import { Badge, BrandMark, cn, DataTicker } from "../components/ui";

const STEP_KEY = "hysl.tutorial.step.v1";

function loadStep(): number {
  try {
    const raw = Number(localStorage.getItem(STEP_KEY));
    return Number.isFinite(raw) && raw >= 0 && raw < TUTORIAL_STEPS.length ? raw : 0;
  } catch {
    return 0;
  }
}

function StepVisual({ step }: { step: TutorialStep }) {
  if (step.visual === "select") return <SelectVisual />;
  if (step.visual === "authorize") return <AuthorizeVisual />;
  if (step.visual === "launch") return <LaunchVisual />;
  if (step.visual === "terminal") return <TerminalVisual />;
  if (step.visual === "flag") return <FlagVisual />;
  return <ReviewVisual />;
}

function Frame({ label, aside, children }: { label: string; aside?: string; children: React.ReactNode }) {
  return (
    <div className="hud-panel overflow-hidden">
      <div className="flex items-center justify-between border-b border-line bg-[#0d0d10] px-4 py-2.5">
        <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-mist-600">
          <span className="h-1.5 w-1.5 bg-cyber-400/70" />
          {label}
        </div>
        {aside ? <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">{aside}</span> : null}
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </div>
  );
}

function MockSelect({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">{label}</p>
      <div className="mt-1.5 flex h-9 items-center justify-between border border-line-strong bg-[#0b0b0d] px-3 text-[13px] text-mist-200">
        <span className="truncate">{value}</span>
        <span className="ml-2 font-mono text-[10px] text-mist-600">▼</span>
      </div>
      {hint ? <p className="mt-1.5 text-[12px] leading-6 text-mist-600">{hint}</p> : null}
    </div>
  );
}

function SelectVisual() {
  return (
    <div className="space-y-3">
      <Frame label="演练大厅 / range control" aside="console">
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <MockSelect label="演练" value="EX-DEMO-001 · Web 入口命令执行演练" />
          <MockSelect label="场景" value="示例：Web 入口命令执行（L2）" />
          <div className="flex items-end">
            <span className="flex h-9 items-center border border-cyber-400/50 bg-cyber-500/15 px-3 font-mono text-[11px] uppercase tracking-[0.1em] text-cyber-300">
              开局前校验
            </span>
          </div>
        </div>
        <div className="mt-4 grid gap-2 border-t border-line pt-3 sm:grid-cols-3">
          {[
            { k: "知识域", v: "K1 Web 应用安全" },
            { k: "深度", v: "L2 多步利用与横向" },
            { k: "关卡", v: "2 个 · 160 分" },
          ].map((item) => (
            <div key={item.k} className="border border-line bg-[#101013]/80 px-3 py-2">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-mist-600">{item.k}</p>
              <p className="mt-1 text-[13px] text-mist-200">{item.v}</p>
            </div>
          ))}
        </div>
      </Frame>
      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-mist-600">
        {SCENE_TYPES.map((type) => (
          <span key={type.code} className="border border-line px-2 py-1">
            {type.code} · {type.name}
          </span>
        ))}
        <span className="text-mist-600/70">选类型与深度 → 公开目录筛选</span>
      </div>
    </div>
  );
}

function AuthorizeVisual() {
  return (
    <Frame label="授权书 / authorization" aside="AUTHZ-DEMO-0001">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-mist-100">示例演练授权书</p>
          <p className="mt-0.5 font-mono text-[11px] tracking-[0.08em] text-mist-600">AUTHZ-DEMO-0001</p>
        </div>
        <Badge tone="jade">已签署 · 生效中</Badge>
      </div>
      <dl className="mt-4 space-y-1.5 text-[13px]">
        {[
          ["目标网段", "10.60.10.0/24"],
          ["时间窗", "今日 09:00 → 明日 09:00"],
          ["参与人", "commander1, trainee1, trainee2"],
          ["签署人", "林岚 · 浩宇软件 安全部"],
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 border-b border-line pb-1.5 last:border-0">
            <dt className="text-mist-600">{label}</dt>
            <dd className="text-right font-mono text-mist-300">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 border border-amber-400/30 bg-amber-400/[0.06] px-3 py-2">
        <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-amber-400">prohibited</p>
        <p className="mt-1 text-[12px] leading-6 text-mist-400">禁止攻击授权网段以外的资产；禁止破坏性载荷；禁止将凭据用于演练之外。</p>
      </div>
    </Frame>
  );
}

function LaunchVisual() {
  const checks = [
    ["演练状态", "EX-DEMO-001 已激活", true],
    ["授权书", "AUTHZ-DEMO-0001 · signed", true],
    ["场景状态", "示例：Web 入口命令执行 · published", true],
    ["目标网段", "10.60.10.0/24 已被授权覆盖", true],
  ] as const;
  return (
    <Frame label="开局前校验 / preflight" aside="4 checks">
      <div className="space-y-2">
        {checks.map(([label, detail, passed]) => (
          <div key={label} className="flex items-start gap-3 border border-line bg-[#101013]/80 px-3 py-2">
            <span
              className={cn(
                "mt-0.5 border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em]",
                passed ? "border-jade-400/40 bg-jade-400/10 text-jade-400" : "border-rose-400/40 bg-rose-400/10 text-rose-400",
              )}
            >
              {passed ? "通过" : "阻断"}
            </span>
            <div className="min-w-0">
              <p className="text-[13px] text-mist-200">{label}</p>
              <p className="mt-0.5 truncate font-mono text-[11px] text-mist-600">{detail}</p>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
        <span className="font-mono text-[11px] text-jade-400">全部合规检查通过</span>
        <span className="flex h-9 items-center border border-cyber-400/60 bg-cyber-500 px-4 font-mono text-[11px] uppercase tracking-[0.12em] text-mist-100">
          确认开局
        </span>
      </div>
    </Frame>
  );
}

function TerminalVisual() {
  const lines: Array<[string, string]> = [
    ["prompt", "$ curl -s -o /dev/null -w \"%{http_code}\\n\" http://10.60.10.10:8080/"],
    ["out", "200"],
    ["prompt", "$ id"],
    ["out", "uid=33(www-data) gid=33(www-data) groups=33(www-data)"],
    ["prompt", "$ cat /flag"],
    ["ok", "HYSL{...}"],
  ];
  return (
    <div className="ops-terminal overflow-hidden">
      <div className="flex items-center justify-between border-b border-line bg-[#0d0d10] px-4 py-2 font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">
        <span className="flex items-center gap-2">
          <span className="h-1.5 w-1.5 bg-jade-400" />
          browser terminal · inst-xxxx
        </span>
        <span>wss://.../ws/v1/terminal</span>
      </div>
      <div className="space-y-1.5 p-4 font-mono text-[12.5px] leading-6 sm:text-[13px]">
        {lines.map(([tone, text], index) => (
          <p
            key={`${tone}-${index}`}
            className={cn(
              "break-all",
              tone === "prompt" ? "text-mist-300" : tone === "ok" ? "text-jade-400" : "text-mist-500",
            )}
          >
            {text}
          </p>
        ))}
        <p className="flex items-center gap-1 text-mist-300">
          $<span className="inline-block h-4 w-2 animate-pulse bg-cyber-400/80" />
        </p>
      </div>
    </div>
  );
}

function FlagVisual() {
  return (
    <Frame label="提交关卡 / capture" aside="instance · running">
      <div className="space-y-3">
        <MockSelect label="关卡" value="获取命令执行权限（100 分）" />
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">flag</p>
          <div className="mt-1.5 flex h-9 items-center border border-cyber-400/50 bg-[#0b0b0d] px-3 font-mono text-[13px] text-mist-100">
            HYSL{"{"}rce_via_parameter_injection{"}"}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex h-9 items-center border border-cyber-400/60 bg-cyber-500 px-4 font-mono text-[11px] uppercase tracking-[0.12em] text-mist-100">
            提交
          </span>
          <span className="font-mono text-[12px] text-jade-400">关卡通过 · 当前总分 236.4</span>
        </div>
      </div>
    </Frame>
  );
}

function ReviewVisual() {
  const rows = [
    ["关卡分 × 深度系数", "160 × 1.2", "192.0"],
    ["技能点覆盖", "9 / 10 技能点", "18.0"],
    ["过程分", "双通道 · 事件密度", "8.6"],
    ["报告分", "复核 80 分折算", "16.0"],
  ];
  return (
    <div className="space-y-3">
      <Frame label="评分明细 / score sheet" aside="formula">
        <div className="space-y-2">
          {rows.map(([label, detail, value]) => (
            <div key={label} className="flex items-center justify-between gap-3 border-b border-line pb-2 text-[13px] last:border-0">
              <div className="min-w-0">
                <p className="text-mist-200">{label}</p>
                <p className="mt-0.5 truncate font-mono text-[11px] text-mist-600">{detail}</p>
              </div>
              <span className="hud-readout text-base text-cyber-300">{value}</span>
            </div>
          ))}
          <div className="flex items-center justify-between border border-cyber-400/30 bg-cyber-500/10 px-3 py-2">
            <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-mist-400">total</span>
            <span className="hud-readout text-xl font-semibold text-cyber-300">234.6</span>
          </div>
        </div>
      </Frame>
      <Frame label="知识域覆盖 / K1–K10" aside="review">
        <div className="grid grid-cols-5 gap-1.5">
          {DOMAINS.map((domain, index) => {
            const tone = index < 3 ? "jade" : index < 6 ? "amber" : "none";
            return (
              <div
                key={domain.code}
                className={cn(
                  "border px-2 py-1.5 text-center",
                  tone === "jade"
                    ? "border-jade-400/30 bg-jade-400/10"
                    : tone === "amber"
                      ? "border-amber-400/25 bg-amber-400/[0.07]"
                      : "border-line bg-[#101013]/60",
                )}
              >
                <p className="font-mono text-[11px] text-mist-300">{domain.code}</p>
                <p className="mt-0.5 truncate font-mono text-[9px] uppercase tracking-wide text-mist-600">
                  {tone === "jade" ? "covered" : tone === "amber" ? "partial" : "none"}
                </p>
              </div>
            );
          })}
        </div>
        <p className="mt-3 font-mono text-[11px] leading-6 text-mist-600">
          报告归档编号 HYSL-AR-YYYYMMDD-NNN · 导出 HTML / PDF
        </p>
      </Frame>
    </div>
  );
}

export default function TutorialPage() {
  const [index, setIndex] = useState(loadStep);
  const step = TUTORIAL_STEPS[index];
  const progress = ((index + 1) / TUTORIAL_STEPS.length) * 100;

  useEffect(() => {
    markGuideSeen();
    try {
      localStorage.setItem(STEP_KEY, String(index));
    } catch {
      // 忽略隐私模式下的写入失败。
    }
  }, [index]);

  return (
    <div className="page-enter relative min-h-screen overflow-hidden">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute inset-0 bg-[radial-gradient(1000px_640px_at_12%_0%,rgba(125,21,34,0.12),transparent_62%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:72px_72px] [mask-image:radial-gradient(900px_600px_at_30%_20%,#000_20%,transparent_78%)]" />
      </div>

      <header className="sticky top-0 z-40 border-b border-line bg-[#08080a]/88 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3 lg:px-8">
          <div className="flex items-center gap-3">
            <Link to="/" className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-mist-500 transition-colors hover:text-cyber-300">
              ← 返回门户
            </Link>
            <span className="h-4 w-px bg-line-strong" />
            <BrandMark size="xs" />
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-cyber-400/60">academy / 新手教程</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600 sm:block">
              STEP {String(index + 1).padStart(2, "0")} / {String(TUTORIAL_STEPS.length).padStart(2, "0")}
            </span>
            <Link
              to="/console"
              className="border border-cyber-400/50 bg-cyber-500/10 px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.12em] text-cyber-300 transition-colors hover:border-cyber-400 hover:text-mist-100"
            >
              进入靶场 →
            </Link>
          </div>
        </div>
        <div className="h-[2px] w-full bg-line">
          <div className="h-full bg-gradient-to-r from-cyber-500 to-cyber-300 transition-[width] duration-500" style={{ width: `${progress}%` }} />
        </div>
      </header>

      <DataTicker
        className="relative z-10"
        items={["ACADEMY / SIX STEPS", "SELECT → AUTHORIZE → LAUNCH", "TERMINAL → FLAG → REVIEW", "AUTHORIZED RANGE ONLY"]}
      />

      <main className="relative z-10 mx-auto grid max-w-6xl gap-6 px-5 py-8 lg:grid-cols-[280px_1fr] lg:px-8 lg:py-10">
        <aside className="lg:sticky lg:top-[88px] lg:self-start">
          <div className="hud-panel p-4">
            <p className="hud-kicker">tutorial route</p>
            <p className="mt-2 text-sm font-semibold tracking-wide text-mist-100">第一次完整演练</p>
            <p className="mt-1.5 text-[12.5px] leading-7 text-mist-500">
              按真实界面顺序走一遍：选靶、签授权、开局、用终端、提交 flag、看复盘报告。
            </p>
            <ol className="mt-4 space-y-1">
              {TUTORIAL_STEPS.map((item, itemIndex) => {
                const active = itemIndex === index;
                const done = itemIndex < index;
                return (
                  <li key={item.key}>
                    <button
                      onClick={() => setIndex(itemIndex)}
                      aria-current={active ? "step" : undefined}
                      className={cn(
                        "flex w-full items-center gap-3 border px-3 py-2 text-left transition-all duration-300",
                        active
                          ? "border-cyber-400/45 bg-cyber-500/10"
                          : "border-transparent hover:border-line hover:bg-[#141417]/70",
                      )}
                    >
                      <span
                        className={cn(
                          "grid h-6 w-6 shrink-0 place-items-center border font-mono text-[10px]",
                          active
                            ? "border-cyber-400/60 bg-cyber-500/20 text-cyber-300"
                            : done
                              ? "border-jade-400/35 bg-jade-400/10 text-jade-400"
                              : "border-line-strong text-mist-600",
                        )}
                      >
                        {done ? "✓" : item.index}
                      </span>
                      <span className={cn("text-[13px] tracking-wide", active ? "text-mist-100" : "text-mist-400")}>
                        {item.title}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <div className="mt-4 border-t border-line pt-3">
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">需要授权</p>
              <p className="mt-1.5 text-[12px] leading-6 text-mist-500">
                教程可匿名阅读；开局与终端需要账号，账号由演练负责人或靶场管理员开通。
              </p>
            </div>
          </div>
        </aside>

        <section key={step.key} className="animate-rise min-w-0 space-y-5">
          <div className="hud-panel hud-corners p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono text-[12px] tracking-[0.28em] text-cyber-400/60">STEP {step.index}</span>
              <span className="h-px w-8 bg-gradient-to-r from-cyber-400/70 to-transparent" />
              <span className="hud-kicker">{step.en}</span>
            </div>
            <h1 className="mt-3 text-2xl font-semibold tracking-[0.04em] text-mist-100 sm:text-3xl">{step.title}</h1>
            <p className="mt-3 max-w-2xl text-[14px] leading-8 text-mist-300">{step.goal}</p>
          </div>

          <StepVisual step={step} />

          <div className="grid gap-4 lg:grid-cols-[1.25fr_0.75fr]">
            <div className="hud-panel p-5">
              <p className="hud-kicker">操作步骤</p>
              <ol className="mt-4 space-y-3">
                {step.actions.map((action, actionIndex) => (
                  <li key={action} className="flex gap-3">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center border border-line-strong font-mono text-[10px] text-cyber-300">
                      {actionIndex + 1}
                    </span>
                    <p className="text-[13.5px] leading-8 text-mist-300">{action}</p>
                  </li>
                ))}
              </ol>
            </div>
            <div className="space-y-3">
              <div className="hud-panel border-amber-400/20 p-5">
                <p className="hud-kicker text-amber-400/70">注意</p>
                <ul className="mt-3 space-y-2.5">
                  {step.tips.map((tip) => (
                    <li key={tip} className="flex gap-2 text-[12.5px] leading-7 text-mist-400">
                      <span className="mt-2 h-1 w-1 shrink-0 bg-amber-400/80" />
                      {tip}
                    </li>
                  ))}
                </ul>
              </div>
              <Link
                to={step.entry.path}
                className="group flex items-center justify-between border border-line-strong px-4 py-3 transition-colors hover:border-cyber-400/50 hover:bg-cyber-500/[0.06]"
              >
                <span>
                  <span className="block font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">对应入口</span>
                  <span className="mt-1 block text-[13px] text-mist-200 group-hover:text-cyber-300">{step.entry.label}</span>
                </span>
                <span className="font-mono text-[12px] text-mist-600 transition-transform group-hover:translate-x-1 group-hover:text-cyber-300">
                  →
                </span>
              </Link>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
            <button
              onClick={() => setIndex((current) => Math.max(0, current - 1))}
              disabled={index === 0}
              className="border border-line-strong px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.12em] text-mist-400 transition-colors hover:border-line-strong hover:text-mist-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              ← 上一步
            </button>
            <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-mist-600">
              {step.title} · {step.en}
            </span>
            {index < TUTORIAL_STEPS.length - 1 ? (
              <button
                onClick={() => setIndex((current) => Math.min(TUTORIAL_STEPS.length - 1, current + 1))}
                className="border border-cyber-400/50 bg-cyber-500/10 px-5 py-2.5 font-mono text-[11px] uppercase tracking-[0.12em] text-cyber-300 transition-colors hover:border-cyber-400 hover:bg-cyber-500/20 hover:text-mist-100"
              >
                下一步 →
              </button>
            ) : (
              <Link
                to="/console"
                className="border border-cyber-400/60 bg-cyber-500 px-5 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-mist-100 transition-colors hover:bg-cyber-400"
              >
                完成，去演练大厅 →
              </Link>
            )}
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {DEPTH_DETAILS.map((depth) => (
              <div key={depth.code} className="border border-line bg-[#101013]/60 px-3 py-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[12px] text-cyber-300">{depth.code}</span>
                  <span className="font-mono text-[10px] text-mist-600">×{depth.coefficient.toFixed(1)}</span>
                </div>
                <p className="mt-1 text-[12px] leading-6 text-mist-400">{depth.label}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-line px-5 py-6 lg:px-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">
          <span>
            {BRAND.nameZh} · {BRAND.nameEn} · {PLATFORM_VERSION}
          </span>
          <span className="text-jade-400/60">authorized environment / audit trail enabled</span>
        </div>
      </footer>
    </div>
  );
}
