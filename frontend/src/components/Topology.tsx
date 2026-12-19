import type { SceneStage, SceneTarget } from "../lib/types";
import { cn } from "./ui";

type Props = {
  targets: SceneTarget[];
  stages: SceneStage[];
  litStages?: number;
  className?: string;
};

function layout(count: number): Array<{ x: number; y: number }> {
  if (count <= 1) return [{ x: 50, y: 50 }];
  const positions = [{ x: 20, y: 50 }];
  const rest = count - 1;
  for (let index = 0; index < rest; index += 1) {
    const y = rest === 1 ? 50 : 16 + (68 * index) / (rest - 1);
    positions.push({ x: 74, y });
  }
  return positions;
}

const channelLabel: Record<string, string> = {
  browser_terminal: "浏览器终端",
  jumpbox: "跳板机",
  both: "双通道",
};

export function Topology({ targets, stages, litStages = 0, className }: Props) {
  if (targets.length === 0) {
    return <div className={cn("grid h-56 place-items-center rounded-xl border border-dashed border-line-strong text-xs text-mist-600", className)}>场景未声明靶标拓扑</div>;
  }
  const positions = layout(targets.length);
  const indexOf = (key: string) => Math.max(0, targets.findIndex((item) => item.key === key));

  const stageEdges = stages
    .map((stage, index) => ({ stage, index }))
    .filter(({ stage }, index) => index === 0 || stages[index - 1].target !== stage.target)
    .map(({ stage, index }) => {
      const from = positions[Math.max(0, indexOf(stages[Math.max(0, index - 1)].target))];
      const to = positions[indexOf(stage.target)];
      return { from, to, index, technique: stage.technique, targetKey: stage.target, primary: true };
    })
    .filter((edge) => edge.from && edge.to);

  // 未被攻击路径串联的靶标补一条入口连线，保证拓扑完整可读。
  const linked = new Set(stageEdges.map((edge) => edge.targetKey));
  const entryEdges = targets
    .map((target, index) => ({ target, index }))
    .filter(({ target, index }) => index > 0 && !linked.has(target.key))
    .map(({ target, index }) => ({
      from: positions[0],
      to: positions[index],
      index: stages.length + index,
      technique: "入口可达",
      targetKey: target.key,
      primary: false,
    }));

  const edges = [...stageEdges, ...entryEdges];

  return (
    <div className={cn("ops-terminal scan-overlay relative h-[320px] w-full overflow-hidden", className)}>
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.025)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.025)_1px,transparent_1px)] bg-[size:28px_28px] opacity-70" />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_50%,rgba(125,21,34,0.1),transparent_45%)]" />
      <div className="absolute left-3 top-2.5 z-10 flex items-center gap-2 font-mono text-[8px] uppercase tracking-[0.2em] text-cyber-400/55">
        <span className="h-1 w-1 bg-jade-400 shadow-[0_0_6px_rgba(216,169,42,0.6)]" />
        live topology
      </div>
      <div className="absolute right-3 top-2.5 z-10 font-mono text-[8px] tracking-[0.12em] text-mist-600">X:74.0 / Y:32.8 / GRID 28</div>
      <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <marker id="topology-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
            <path d="M0,0 L6,3 L0,6 Z" fill="#b02536" opacity="0.8" />
          </marker>
          <filter id="topology-glow">
            <feGaussianBlur stdDeviation="1.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        {edges.map((edge) => {
          const lit = edge.index < litStages;
          return (
            <line
              key={`${edge.targetKey}-${edge.index}`}
              x1={edge.from.x}
              y1={edge.from.y}
              x2={edge.to.x}
              y2={edge.to.y}
              stroke={lit ? "#b02536" : "#4a1f25"}
              strokeWidth={lit ? 1.8 : 1}
              strokeDasharray={lit ? "5 4" : "3 2"}
              className={lit ? "topology-edge" : undefined}
              markerEnd="url(#topology-arrow)"
              vectorEffect="non-scaling-stroke"
              opacity={lit ? 0.9 : 0.55}
              filter={lit ? "url(#topology-glow)" : undefined}
            />
          );
        })}
      </svg>

      {targets.map((target, index) => {
        const position = positions[index];
        const isEntry = index === 0;
        return (
          <div
            key={target.key}
            className={cn(
              "absolute w-[42%] max-w-[220px] -translate-x-1/2 -translate-y-1/2 border bg-[#0c0607]/95 px-3 py-2 backdrop-blur",
              isEntry
                ? "border-cyber-400/55 shadow-[0_0_28px_-8px_rgba(176,37,54,0.35),inset_0_0_18px_rgba(176,37,54,0.06)]"
                : "border-line-strong hover:border-cyber-400/30",
            )}
            style={{ left: `${position.x}%`, top: `${position.y}%`, clipPath: "polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)" }}
          >
            {isEntry ? <span className="absolute -left-px top-2 h-4 w-px bg-cyber-300 shadow-[0_0_8px_rgba(176,37,54,0.45)]" /> : null}
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[11px] font-medium text-mist-100">{target.name}</span>
              <span className={cn("shrink-0 border px-1 py-0.5 font-mono text-[8px] uppercase", isEntry ? "border-cyber-400/30 bg-cyber-500/10 text-cyber-300" : "border-line bg-ink-800 text-mist-500")}>
                {isEntry ? "ENTRY" : channelLabel[target.channel] ?? target.channel}
              </span>
            </div>
            <p className="mt-1 truncate font-mono text-[9px] text-mist-600">{String(index + 1).padStart(2, "0")} / {target.key}</p>
            <p className="mt-1 truncate font-mono text-[9px] text-cyber-300/60">
              {target.scheme}://{target.network.split("/")[0]}:{target.internalPort}
            </p>
          </div>
        );
      })}

      <div className="absolute bottom-2 left-3 right-3 flex flex-wrap items-center gap-3 border-t border-cyber-400/10 pt-2 font-mono text-[8px] uppercase tracking-[0.1em] text-mist-600">
        <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 bg-cyber-400 shadow-[0_0_8px_rgba(176,37,54,0.4)]" /> 边界入口</span>
        <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 bg-line-strong" /> 内部靶标</span>
        <span className="ml-auto text-cyber-400/50">阶段点亮 {Math.min(litStages, stages.length)}/{stages.length}</span>
      </div>
    </div>
  );
}
