import { createPortal } from "react-dom";
import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";

export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

// 品牌标：统一使用 public/brand/hysl-mark.png，方形裁切、深色底适配，小尺寸下保持清晰。
const brandSizes = { xs: "h-8 w-8", sm: "h-9 w-9", md: "h-10 w-10", lg: "h-11 w-11" } as const;

export function BrandMark({
  size = "md",
  className,
  alt = "浩宇攻防实验室",
}: {
  size?: keyof typeof brandSizes;
  className?: string;
  alt?: string;
}) {
  return (
    <img
      src="/brand/hysl-mark.png"
      alt={alt}
      draggable={false}
      className={cn("shrink-0 select-none object-contain", brandSizes[size], className)}
    />
  );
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
    <header className="relative flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
      <span className="absolute left-0 top-4 h-[calc(100%-2rem)] w-px bg-gradient-to-b from-cyber-400/80 to-transparent" />
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="h-1.5 w-1.5 rotate-45 bg-cyber-400 shadow-[0_0_10px_rgba(176,37,54,0.4)]" />
          <h2 className="text-[14px] font-semibold tracking-[0.08em] text-mist-100">{title}</h2>
          {code ? <span className="hud-kicker ml-1 text-cyber-400/45">{code}</span> : null}
        </div>
        {description ? <p className="mt-1.5 max-w-3xl text-[13px] leading-8 text-mist-500">{description}</p> : null}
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
        "inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[12px] uppercase tracking-[0.12em]",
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
      "border border-cyber-400/60 bg-cyber-500 text-mist-100 hover:border-cyber-400 hover:bg-cyber-400 disabled:border-line disabled:bg-ink-800 disabled:text-mist-600",
    ghost:
      "border border-line-strong bg-ink-900/60 text-mist-300 hover:border-cyber-400/45 hover:bg-cyber-500/10 hover:text-mist-100",
    danger: "border border-rose-400/40 bg-rose-400/[0.08] text-rose-400 hover:bg-rose-400/15",
    subtle: "bg-ink-800 text-mist-300 hover:bg-ink-700",
  };
  const sizes = { sm: "h-8 px-3 text-[13px]", md: "h-10 px-4 text-xs" };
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
      <span className="font-mono text-[12px] uppercase tracking-[0.16em] text-mist-500">{label}</span>
      {children}
      {hint ? <span className="text-[13px] leading-relaxed text-mist-600">{hint}</span> : null}
    </label>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "h-10 rounded-none border border-line-strong bg-[#0b0b0d] px-3 text-sm text-mist-100 placeholder:text-mist-600",
        "outline-none transition-all focus:border-cyber-400/70 focus:shadow-[0_0_16px_-8px_rgba(176,37,54,0.6)]",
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
        "h-10 rounded-none border border-line-strong bg-[#0b0b0d] px-3 text-sm text-mist-100",
        "outline-none transition-all focus:border-cyber-400/70 focus:shadow-[0_0_16px_-8px_rgba(176,37,54,0.6)]",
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
      <span className="absolute right-0 top-0 h-8 w-8 bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.05),transparent_70%)]" />
      <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.24em] text-mist-600">
        <span>{label}</span>
        <span className={cn("h-1.5 w-1.5", dot, "shadow-[0_0_8px_currentColor]")} />
      </div>
      <div className="hud-readout mt-2 text-2xl font-semibold text-mist-100">{value}</div>
      {hint ? <div className="mt-1.5 truncate font-mono text-[12px] tracking-wide text-mist-600">{hint}</div> : null}
      <div className="tick-bar mt-3" />
    </div>
  );
}

export function Empty({ title, description }: { title: string; description?: string }) {
  return (
    <div className="relative flex flex-col items-center justify-center gap-2 border border-dashed border-line-strong px-6 py-12 text-center">
      <span className="font-mono text-[11px] uppercase tracking-[0.3em] text-cyber-400/40">no signal</span>
      <p className="text-sm text-mist-300">{title}</p>
      {description ? <p className="max-w-md text-xs leading-relaxed text-mist-600">{description}</p> : null}
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 border border-rose-400/40 bg-rose-400/[0.07] px-3 py-2 font-mono text-[13px] leading-relaxed text-rose-400 shadow-[inset_0_0_24px_rgba(192,57,43,0.08)]">
      <span className="mt-1 h-1.5 w-1.5 shrink-0 bg-rose-400 shadow-[0_0_8px_rgba(192,57,43,0.9)]" />
      <span>{children}</span>
    </div>
  );
}

export function StatusDot({ tone = "cyan" }: { tone?: Tone }) {
  const palette: Record<Tone, string> = {
    cyan: "bg-cyber-400 shadow-[0_0_8px_rgba(176,37,54,0.55)]",
    jade: "bg-jade-400 shadow-[0_0_8px_rgba(216,169,42,0.5)]",
    amber: "bg-amber-400 shadow-[0_0_8px_rgba(201,139,39,0.5)]",
    rose: "bg-rose-400 shadow-[0_0_8px_rgba(192,57,43,0.5)]",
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
  dirty = false,
  confirmMessage,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
  width?: string;
  dirty?: boolean;
  confirmMessage?: string;
}) {
  function requestClose() {
    if (dirty && !window.confirm(confirmMessage ?? "当前有未保存内容，关闭后将丢失，确定关闭？")) return;
    onClose();
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dirty, onClose, confirmMessage]);

  // 挂到 body，避免祖先的 transform / filter 让 fixed 定位相对整页而不是视口。
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
      className="fixed inset-0 z-50 grid place-items-center bg-[#050507]/94 p-4 backdrop-blur-md"
    >
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:48px_48px]" />
      <div className={cn("hud-panel hud-corners scan-overlay relative w-full p-5", width)}>
        <div className="flex items-start justify-between gap-4 border-b border-line pb-4">
          <div>
            <p className="hud-kicker text-cyber-400/50">system dialog</p>
            <h3 className="mt-2 text-base font-semibold tracking-wide text-mist-100">{title}</h3>
            {description ? <p className="mt-1 text-[13px] leading-8 text-mist-500">{description}</p> : null}
          </div>
          <button
            onClick={requestClose}
            className="border border-line-strong px-2.5 py-1 font-mono text-[12px] uppercase tracking-[0.16em] text-mist-500 transition-colors hover:border-rose-400/50 hover:text-rose-400"
          >
            esc
          </button>
        </div>
        <div className="relative z-10 mt-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
