import { cn } from "./ui";
import type { RingSegment } from "../lib/analysis";

const SEGMENT_COLORS: Record<string, { stroke: string; glow: string }> = {
  level: { stroke: "var(--color-cyber-400)", glow: "rgba(61,214,245,0.55)" },
  process: { stroke: "var(--color-jade-400)", glow: "rgba(74,222,159,0.45)" },
  report: { stroke: "var(--color-amber-400)", glow: "rgba(251,191,92,0.45)" },
};

export function ScoreRing({
  segments,
  weighted,
  total,
  size = 260,
  className,
}: {
  segments: RingSegment[];
  weighted: number;
  total: number;
  size?: number;
  className?: string;
}) {
  const stroke = 14;
  const radius = (size - stroke * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const totalWeight = segments.reduce((sum, item) => sum + item.weight, 0) || 10;
  const gap = 10;

  let offset = 0;
  const arcs = segments.map((segment) => {
    const share = (segment.weight / totalWeight) * (circumference - gap * segments.length);
    const filled = share * Math.min(1, Math.max(0, segment.ratio));
    const arc = { segment, share, filled, offset };
    offset += share + gap;
    return arc;
  });

  return (
    <div className={cn("relative inline-flex items-center justify-center", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--color-line)" strokeWidth={stroke} opacity={0.55} />
        {arcs.map(({ segment, share, filled, offset: start }) => (
          <g key={segment.key}>
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="var(--color-ink-700)"
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={`${Math.max(share - 2, 0)} ${circumference}`}
              strokeDashoffset={-start}
            />
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={SEGMENT_COLORS[segment.key]?.stroke ?? "var(--color-cyber-400)"}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={`${filled} ${circumference}`}
              strokeDashoffset={-start}
              style={{
                filter: `drop-shadow(0 0 6px ${SEGMENT_COLORS[segment.key]?.glow ?? "rgba(61,214,245,0.4)"})`,
                transition: "stroke-dasharray 900ms cubic-bezier(0.2,0.7,0.2,1)",
              }}
            />
          </g>
        ))}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-mist-600">weighted</span>
        <span className="mt-1 font-mono text-5xl font-semibold text-mist-100">{weighted.toFixed(1)}</span>
        <span className="mt-1 text-[11px] text-mist-500">加权达成度 / 100</span>
        <span className="mt-2 rounded-full border border-line-strong bg-ink-900/80 px-2 py-0.5 font-mono text-[10px] text-cyber-300">
          原始总分 {total.toFixed(2)}
        </span>
      </div>
    </div>
  );
}

export function RingLegend({ segments }: { segments: RingSegment[] }) {
  return (
    <ul className="space-y-2.5">
      {segments.map((segment) => (
        <li key={segment.key}>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-mist-300">
              <span
                className="h-2 w-2 rounded-full"
                style={{ background: SEGMENT_COLORS[segment.key]?.stroke ?? "var(--color-cyber-400)" }}
              />
              {segment.label}
              <span className="font-mono text-[10px] text-mist-600">权重 {segment.weight}</span>
            </span>
            <span className="font-mono text-mist-100">
              {segment.raw.toFixed(2)}
              <span className="text-mist-600"> / {segment.max.toFixed(0)}</span>
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-800">
            <div
              className="h-full rounded-full transition-[width] duration-700"
              style={{
                width: `${Math.min(100, segment.ratio * 100)}%`,
                background: SEGMENT_COLORS[segment.key]?.stroke ?? "var(--color-cyber-400)",
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
