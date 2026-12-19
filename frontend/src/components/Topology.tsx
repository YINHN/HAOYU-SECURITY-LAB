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
    <div className={cn("relative h-[300px] w-full overflow-hidden rounded-xl border border-line bg-ink-950/60", className)}>
      <div className="pointer-events-none absolute inset-0 grid-backdrop opacity-30" />
      <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <marker id="topology-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
            <path d="M0,0 L6,3 L0,6 Z" fill="#3dd6f5" opacity="0.7" />
          </marker>
        </defs>
        {edges.map((edge) => (
          <line
            key={`${edge.targetKey}-${edge.index}`}
            x1={edge.from.x}
            y1={edge.from.y}
            x2={edge.to.x}
            y2={edge.to.y}
            stroke={edge.index < litStages ? "#3dd6f5" : "#26344a"}
            strokeWidth={edge.index < litStages ? 1.4 : 1}
            strokeDasharray={edge.index < litStages ? "0" : "3 2"}
            markerEnd="url(#topology-arrow)"
            vectorEffect="non-scaling-stroke"
            opacity={edge.index < litStages ? 0.75 : 0.6}
          />
        ))}
      </svg>

      {targets.map((target, index) => {
        const position = positions[index];
        const isEntry = index === 0;
        return (
          <div
            key={target.key}
            className={cn(
              "absolute w-[42%] max-w-[220px] -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-ink-900/90 px-3 py-2 backdrop-blur",
              isEntry ? "border-cyber-500/45 shadow-[0_0_24px_-10px_rgba(61,214,245,0.7)]" : "border-line-strong",
            )}
            style={{ left: `${position.x}%`, top: `${position.y}%` }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-mist-100">{target.name}</span>
              <span className={cn("shrink-0 rounded px-1 py-0.5 font-mono text-[9px]", isEntry ? "bg-cyber-500/15 text-cyber-300" : "bg-ink-800 text-mist-500")}>
                {isEntry ? "ENTRY" : channelLabel[target.channel] ?? target.channel}
              </span>
            </div>
            <p className="mt-1 truncate font-mono text-[10px] text-mist-600">{target.key}</p>
            <p className="mt-1 truncate font-mono text-[10px] text-mist-500">
              {target.scheme}://{target.network.split("/")[0]}:{target.internalPort}
            </p>
          </div>
        );
      })}

      <div className="absolute bottom-2 left-3 flex flex-wrap gap-3 font-mono text-[10px] text-mist-600">
        <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-cyber-400" /> 边界入口</span>
        <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-line-strong" /> 内部靶标</span>
        <span>阶段点亮 {Math.min(litStages, stages.length)}/{stages.length}</span>
      </div>
    </div>
  );
}
