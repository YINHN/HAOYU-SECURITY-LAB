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
  if (value >= 2) return { text: "text-jade-400", bar: "bg-jade-400", label: "已覆盖", border: "border-jade-400/35" };
  if (value >= 1) return { text: "text-amber-400", bar: "bg-amber-400", label: "部分覆盖", border: "border-amber-400/35" };
  return { text: "text-mist-600", bar: "bg-line-strong", label: "未覆盖", border: "border-line" };
};

export function DomainMatrix({ values, mode = "density", active, onSelect, compact }: Props) {
  const max = mode === "density" ? Math.max(1, ...DOMAINS.map((domain) => values[domain.code] ?? 0)) : 2;

  return (
    <div className={cn("grid gap-2", compact ? "grid-cols-2 sm:grid-cols-5" : "grid-cols-2 sm:grid-cols-5 xl:grid-cols-5")}>
      {DOMAINS.map((domain) => {
        const value = values[domain.code] ?? 0;
        const tone = coverageTone(value);
        const selected = active === domain.code;
        return (
          <button
            key={domain.code}
            type="button"
            title={`${domain.code} ${domain.name}：${domain.scope}`}
            onClick={() => onSelect?.(domain.code)}
            className={cn(
              "group relative overflow-hidden rounded-xl border bg-ink-900/70 px-3 py-2.5 text-left transition-colors",
              mode === "coverage" ? tone.border : selected ? "border-cyber-500/50" : "border-line hover:border-cyber-500/35",
              onSelect ? "cursor-pointer" : "cursor-default",
            )}
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-[11px] tracking-wider text-cyber-300/90">{domain.code}</span>
              {mode === "coverage" ? (
                <span className={cn("font-mono text-[10px]", tone.text)}>{tone.label}</span>
              ) : (
                <span className="font-mono text-sm text-mist-100">{value}</span>
              )}
            </div>
            <p className="mt-1 truncate text-[11px] text-mist-400">{domain.short}</p>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-ink-800">
              <div
                className={cn("h-full rounded-full transition-[width] duration-700", mode === "coverage" ? tone.bar : "bg-cyber-500/70")}
                style={{ width: `${mode === "coverage" ? (value / max) * 100 : (value / max) * 100}%` }}
              />
            </div>
            {selected ? <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-cyber-400" /> : null}
          </button>
        );
      })}
    </div>
  );
}
