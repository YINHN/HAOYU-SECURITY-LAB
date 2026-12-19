import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn("hud-panel hud-corners", className)}>{children}</section>;
}

export function PanelHeader({
  title,
  description,
  actions,
  code,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  code?: string;
}) {
  return (
    <header className="relative flex flex-wrap items-start justify-between gap-3 border-b border-cyber-400/10 px-5 py-4">
      <span className="absolute left-0 top-4 h-[calc(100%-2rem)] w-px bg-gradient-to-b from-cyber-400/80 to-transparent" />
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="h-1.5 w-1.5 rotate-45 bg-cyber-400 shadow-[0_0_10px_rgba(255,43,61,0.95)]" />
          <h2 className="text-[13px] font-semibold tracking-[0.08em] text-mist-100">{title}</h2>
          {code ? <span className="hud-kicker ml-1 text-cyber-400/45">{code}</span> : null}
        </div>
        {description ? <p className="mt-1.5 max-w-3xl text-[11px] leading-5 text-mist-500">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </header>
  );
}

type Tone = "cyan" | "jade" | "amber" | "rose" | "neutral";

const toneStyles: Record<Tone, string> = {
  cyan: "border-cyber-400/40 bg-cyber-500/10 text-cyber-300",
  jade: "border-jade-400/40 bg-jade-400/10 text-jade-400",
  amber: "border-amber-400/40 bg-amber-400/10 text-amber-400",
  rose: "border-rose-400/40 bg-rose-400/10 text-rose-400",
  neutral: "border-line-strong bg-ink-800 text-mist-300",
};

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.12em]",
        toneStyles[tone],
      )}
    >
      <span className={cn("h-1 w-1", tone === "rose" ? "bg-rose-400" : tone === "amber" ? "bg-amber-400" : tone === "jade" ? "bg-jade-400" : "bg-cyber-400")} />
      {children}
    </span>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "danger" | "subtle";
  size?: "sm" | "md";
};

export function Button({ variant = "primary", size = "md", className, ...rest }: ButtonProps) {
  const variants = {
    primary:
      "bg-gradient-to-r from-cyber-500 via-cyber-400 to-cyber-300 text-[#1a0204] shadow-[0_0_28px_-6px_rgba(255,43,61,0.8)] hover:from-cyber-400 hover:via-cyber-300 hover:to-amber-400 disabled:from-cyber-600/40 disabled:via-cyber-600/30 disabled:to-cyber-600/20 disabled:text-ink-950/60 disabled:shadow-none",
    ghost:
      "border border-line-strong bg-ink-900/60 text-mist-300 hover:border-cyber-400/60 hover:bg-cyber-500/10 hover:text-cyber-300",
    danger: "border border-rose-400/40 bg-rose-400/10 text-rose-400 hover:bg-rose-400/20",
    subtle: "bg-ink-800 text-mist-300 hover:bg-ink-700",
  };
  const sizes = { sm: "h-8 px-3 text-[11px]", md: "h-10 px-4 text-xs" };
  return (
    <button
      className={cn(
        "inline-flex items-center justify-center gap-2 font-mono font-semibold uppercase tracking-[0.12em] transition-all duration-200",
        "disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        className,
      )}
      style={{ clipPath: "polygon(0 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%)" }}
      {...rest}
    />
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-500">{label}</span>
      {children}
      {hint ? <span className="text-[11px] leading-relaxed text-mist-600">{hint}</span> : null}
    </label>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "h-10 rounded-none border border-line-strong bg-[#0a0507] px-3 text-sm text-mist-100 placeholder:text-mist-600",
        "shadow-[inset_0_0_18px_rgba(212,0,28,0.05)] outline-none transition-all focus:border-cyber-400/70 focus:shadow-[inset_0_0_22px_rgba(212,0,28,0.12),0_0_20px_-6px_rgba(255,43,61,0.7)]",
        className,
      )}
      {...rest}
    />
  );
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        "h-10 rounded-none border border-line-strong bg-[#0a0507] px-3 text-sm text-mist-100",
        "outline-none transition-all focus:border-cyber-400/70 focus:shadow-[0_0_20px_-6px_rgba(255,43,61,0.7)]",
        className,
      )}
      {...rest}
    >
      {children}
    </select>
  );
}

export function Stat({ label, value, hint, tone = "cyan" }: { label: string; value: ReactNode; hint?: string; tone?: Tone }) {
  const dot = tone === "jade" ? "bg-jade-400" : tone === "rose" ? "bg-rose-400" : tone === "amber" ? "bg-amber-400" : "bg-cyber-400";
  return (
    <div className="hud-panel-soft relative overflow-hidden px-4 py-3">
      <span className="absolute right-0 top-0 h-8 w-8 bg-[radial-gradient(circle_at_top_right,rgba(255,43,61,0.2),transparent_70%)]" />
      <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.24em] text-mist-600">
        <span>{label}</span>
        <span className={cn("h-1.5 w-1.5", dot, "shadow-[0_0_10px_currentColor]")} />
      </div>
      <div className="hud-readout mt-2 text-2xl font-semibold text-mist-100">{value}</div>
      {hint ? <div className="mt-1.5 truncate font-mono text-[10px] tracking-wide text-mist-600">{hint}</div> : null}
      <div className="tick-bar mt-3" />
    </div>
  );
}

export function Empty({ title, description }: { title: string; description?: string }) {
  return (
    <div className="relative flex flex-col items-center justify-center gap-2 border border-dashed border-line-strong px-6 py-12 text-center">
      <span className="font-mono text-[9px] uppercase tracking-[0.3em] text-cyber-400/40">no signal</span>
      <p className="text-sm text-mist-300">{title}</p>
      {description ? <p className="max-w-md text-xs leading-relaxed text-mist-600">{description}</p> : null}
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 border border-rose-400/40 bg-rose-400/[0.07] px-3 py-2 font-mono text-[11px] leading-relaxed text-rose-400 shadow-[inset_0_0_24px_rgba(255,93,115,0.08)]">
      <span className="mt-1 h-1.5 w-1.5 shrink-0 bg-rose-400 shadow-[0_0_8px_rgba(255,93,115,0.9)]" />
      <span>{children}</span>
    </div>
  );
}

export function StatusDot({ tone = "cyan" }: { tone?: Tone }) {
  const palette: Record<Tone, string> = {
    cyan: "bg-cyber-400 shadow-[0_0_12px_rgba(255,43,61,0.9)]",
    jade: "bg-jade-400 shadow-[0_0_12px_rgba(93,255,178,0.85)]",
    amber: "bg-amber-400 shadow-[0_0_12px_rgba(255,200,87,0.85)]",
    rose: "bg-rose-400 shadow-[0_0_12px_rgba(255,93,115,0.85)]",
    neutral: "bg-mist-500",
  };
  return <span className={cn("inline-block h-2 w-2", palette[tone])} />;
}

export function DataTicker({ items, className }: { items: string[]; className?: string }) {
  const loop = [...items, ...items];
  return (
    <div className={cn("ticker", className)} aria-hidden="true">
      <div className="ticker-track">
        {loop.map((item, index) => (
          <span key={`${item}-${index}`} className="ticker-item">
            <span className="ticker-dot" />
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}

export function Modal({
  title,
  description,
  children,
  onClose,
  width = "max-w-lg",
}: {
  title: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
  width?: string;
}) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#030102]/92 p-4 backdrop-blur-md">
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(255,43,61,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(255,43,61,0.05)_1px,transparent_1px)] bg-[size:48px_48px]" />
      <div className={cn("hud-panel hud-corners scan-overlay relative w-full p-5", width)}>
        <div className="flex items-start justify-between gap-4 border-b border-cyber-400/10 pb-4">
          <div>
            <p className="hud-kicker text-cyber-400/50">system dialog</p>
            <h3 className="mt-2 text-base font-semibold tracking-wide text-mist-100">{title}</h3>
            {description ? <p className="mt-1 text-[11px] leading-5 text-mist-500">{description}</p> : null}
          </div>
          <button
            onClick={onClose}
            className="border border-line-strong px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-mist-500 transition-colors hover:border-rose-400/50 hover:text-rose-400"
          >
            esc
          </button>
        </div>
        <div className="relative z-10 mt-4">{children}</div>
      </div>
    </div>
  );
}
