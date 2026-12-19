import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-2xl border border-line bg-ink-850/80 shadow-[0_24px_60px_-40px_rgba(0,0,0,0.9)]", className)}>
      {children}
    </section>
  );
}

export function PanelHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
      <div>
        <h2 className="text-sm font-semibold tracking-wide text-mist-100">{title}</h2>
        {description ? <p className="mt-1 text-xs leading-relaxed text-mist-500">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </header>
  );
}

type Tone = "cyan" | "jade" | "amber" | "rose" | "neutral";

const toneStyles: Record<Tone, string> = {
  cyan: "border-cyber-500/40 bg-cyber-500/10 text-cyber-300",
  jade: "border-jade-400/40 bg-jade-400/10 text-jade-400",
  amber: "border-amber-400/40 bg-amber-400/10 text-amber-400",
  rose: "border-rose-400/40 bg-rose-400/10 text-rose-400",
  neutral: "border-line-strong bg-ink-800 text-mist-300",
};

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", toneStyles[tone])}>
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
      "bg-cyber-500 text-ink-950 hover:bg-cyber-400 focus-visible:outline-cyber-300 disabled:bg-cyber-600/40 disabled:text-ink-900",
    ghost: "border border-line-strong text-mist-300 hover:border-cyber-500/50 hover:text-cyber-300",
    danger: "border border-rose-400/40 bg-rose-400/10 text-rose-400 hover:bg-rose-400/20",
    subtle: "bg-ink-800 text-mist-300 hover:bg-ink-700",
  };
  const sizes = { sm: "h-8 px-3 text-xs", md: "h-10 px-4 text-sm" };
  return (
    <button
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    />
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-mist-300">{label}</span>
      {children}
      {hint ? <span className="text-[11px] leading-relaxed text-mist-600">{hint}</span> : null}
    </label>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "h-10 rounded-lg border border-line-strong bg-ink-900 px-3 text-sm text-mist-100 placeholder:text-mist-600",
        "outline-none transition-colors focus:border-cyber-500/60 focus:ring-1 focus:ring-cyber-500/30",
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
        "h-10 rounded-lg border border-line-strong bg-ink-900 px-3 text-sm text-mist-100",
        "outline-none transition-colors focus:border-cyber-500/60 focus:ring-1 focus:ring-cyber-500/30",
        className,
      )}
      {...rest}
    >
      {children}
    </select>
  );
}

export function Stat({ label, value, hint, tone = "cyan" }: { label: string; value: ReactNode; hint?: string; tone?: Tone }) {
  return (
    <div className="rounded-xl border border-line bg-ink-900/70 px-4 py-3">
      <div className="flex items-center justify-between text-[11px] uppercase tracking-widest text-mist-600">
        <span>{label}</span>
        <span className={cn("h-1.5 w-1.5 rounded-full", tone === "jade" ? "bg-jade-400" : tone === "rose" ? "bg-rose-400" : "bg-cyber-400")} />
      </div>
      <div className="mt-2 font-mono text-2xl font-semibold text-mist-100">{value}</div>
      {hint ? <div className="mt-1 text-[11px] text-mist-600">{hint}</div> : null}
    </div>
  );
}

export function Empty({ title, description }: { title: string; description?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong px-6 py-10 text-center">
      <p className="text-sm text-mist-300">{title}</p>
      {description ? <p className="max-w-md text-xs leading-relaxed text-mist-600">{description}</p> : null}
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-xs leading-relaxed text-rose-400">
      {children}
    </div>
  );
}

export function StatusDot({ tone = "cyan" }: { tone?: Tone }) {
  const palette: Record<Tone, string> = {
    cyan: "bg-cyber-400 shadow-[0_0_12px_rgba(61,214,245,0.8)]",
    jade: "bg-jade-400 shadow-[0_0_12px_rgba(74,222,159,0.8)]",
    amber: "bg-amber-400 shadow-[0_0_12px_rgba(251,191,92,0.8)]",
    rose: "bg-rose-400 shadow-[0_0_12px_rgba(251,113,133,0.8)]",
    neutral: "bg-mist-500",
  };
  return <span className={cn("inline-block h-2 w-2 rounded-full", palette[tone])} />;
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
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink-950/85 p-4 backdrop-blur-sm">
      <div className={cn("w-full rounded-2xl border border-line-strong bg-ink-900 p-5 shadow-2xl", width)}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-mist-100">{title}</h3>
            {description ? <p className="mt-1 text-[11px] leading-5 text-mist-600">{description}</p> : null}
          </div>
          <button onClick={onClose} className="text-xs text-mist-500 transition-colors hover:text-mist-100">
            关闭
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}

