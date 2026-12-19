import { DOMAINS } from "../lib/domains";
import { cn } from "./ui";

type DensityProps = {
  values: Record<string, number>;
  mode?: "density";
  max?: number;
  active?: string | null;
  onSelect?: (code: string) => void;
  compact?: boolean;
};

type CoverageProps = {
  values: Record<string, number>;
  mode: "coverage";
  active?: string | null;
  onSelect?: (code: string) => void;
  compact?: boolean;
};

type Props = DensityProps | CoverageProps;

const coverageTone = (value: number) => {
  if (value >= 2) return { text: "text-jade-400", bar: "bg-jade-400", label: "已覆盖", border: "border-jade-400/30" };
  if (value >= 1) return { text: "text-amber-400", bar: "bg-amber-400", label: "部分覆盖", border: "border-amber-400/30" };
  return { text: "text-mist-600", bar: "bg-line-strong", label: "未覆盖", border: "border-line" };
};

export function DomainMatrix({ values, mode = "density", active, onSelect, compact }: Props) {
  const max = mode === "density" ? Math.max(1, ...DOMAINS.map((domain) => values[domain.code] ?? 0)) : 2;

  return (
    <div className={cn("grid gap-2", compact ? "grid-cols-2 sm:grid-cols-5" : "grid-cols-2 sm:grid-cols-5")}>
      {DOMAINS.map((domain) => {
        const value = values[domain.code] ?? 0;
        const tone = coverageTone(value);
        const selected = active === domain.code;
        const ratio = Math.min(1, value / max);
        return (
          <button
            key={domain.code}
            type="button"
            title={`${domain.code} ${domain.name}：${domain.scope}`}
            onClick={() => onSelect?.(domain.code)}
            className={cn(
              "group relative overflow-hidden border bg-[#040c16]/80 px-3 py-2.5 text-left transition-all duration-300",
              mode === "coverage" ? tone.border : selected ? "border-cyber-400/60 bg-cyber-500/[0.07]" : "border-cyber-400/10 hover:border-cyber-400/35 hover:bg-[#061320]",
              selected && "shadow-[0_0_26px_-12px_rgba(61,240,255,0.9)]",
              onSelect ? "cursor-pointer" : "cursor-default",
            )}
            style={{ clipPath: "polygon(0 0, calc(100% - 9px) 0, 100% 9px, 100% 100%, 0 100%)" }}
          >
            <span
              className={cn(
                "absolute right-0 top-0 h-6 w-6 bg-[linear-gradient(225deg,rgba(61,240,255,0.2),transparent_60%)] transition-opacity",
                selected ? "opacity-100" : "opacity-40 group-hover:opacity-100",
              )}
            />
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-[11px] tracking-[0.12em] text-cyber-300/90">{domain.code}</span>
              {mode === "coverage" ? (
                <span className={cn("font-mono text-[9px] uppercase tracking-wide", tone.text)}>{tone.label}</span>
              ) : (
                <span className="hud-readout text-lg font-semibold text-mist-100">{value}</span>
              )}
            </div>
            <p className="mt-1 truncate text-[10px] tracking-wide text-mist-400">{domain.short}</p>
            <div className="mt-2.5 h-[3px] overflow-hidden bg-[#0a1a28]">
              <div
                className={cn("h-full transition-[width] duration-700", mode === "coverage" ? tone.bar : "bg-cyber-400/80 shadow-[0_0_10px_rgba(61,240,255,0.8)]")}
                style={{ width: `${mode === "coverage" ? (value / max) * 100 : ratio * 100}%` }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between font-mono text-[8px] text-mist-600">
              <span>{mode === "coverage" ? `COVER ${value}/2` : `SCN ${String(value).padStart(2, "0")}`}</span>
              <span className={selected ? "text-cyber-300" : "text-mist-600/60"}>{selected ? "LOCKED" : "FILTER"}</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
