import { Loader2, type LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

/** Join class fragments, dropping falsy ones. */
export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter((part): part is string => typeof part === "string" && part.length > 0).join(" ");
}

export type ButtonVariant = "primary" | "secondary" | "ghost" | "soft" | "danger" | "link";
type ButtonSize = "xs" | "sm" | "md";

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-accent text-paper hover:bg-accent-hover shadow-card",
  secondary: "border border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-surface-2 hover:text-ink",
  ghost: "text-ink-2 hover:bg-surface-2 hover:text-ink",
  soft: "bg-accent-soft text-accent-ink hover:brightness-95",
  danger: "border border-danger/30 bg-surface text-danger hover:bg-danger-soft",
  // A text action beside plain text (the cards' 查看原文): the accent colour says it can be clicked.
  link: "text-accent-ink underline-offset-2 hover:underline",
};

const BUTTON_SIZE: Record<ButtonSize, string> = {
  xs: "h-7 gap-1 px-2 text-xs",
  sm: "h-8 gap-1.5 px-3 text-sm",
  md: "h-9 gap-2 px-3.5 text-sm",
};

/**
 * A button's look, for controls that are not a <button> (a menu's <summary>). Always the UI font:
 * a button in a report heading would otherwise take the heading's serif, and its Chinese falls back to Songti.
 * No display: a <button> is inline-flex; a <summary> must be a block flex, as an inline box it sits on
 * the line of a large heading's text and drops below the buttons beside it.
 */
export function buttonClass(variant: ButtonVariant, size: ButtonSize): string {
  return cn(
    "shrink-0 items-center justify-center rounded-md font-sans font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
    BUTTON_VARIANT[variant],
    BUTTON_SIZE[size],
  );
}

/** A thin upright line between groups of controls in a toolbar; a phone's row of bare icons has no room for it. */
export function ToolbarDivider() {
  return <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-line max-sm:hidden" />;
}

export function Button({
  variant = "secondary",
  size = "sm",
  icon: Icon,
  loading = false,
  className,
  children,
  type = "button",
  disabled,
  compact = false,
  title,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  loading?: boolean;
  /** On a phone only the icon shows; the label stays for screen readers and as the tooltip. */
  compact?: boolean;
}) {
  const iconSize = size === "xs" ? 12 : 14;
  return (
    <button
      type={type}
      disabled={disabled === true || loading}
      title={title ?? (compact && typeof children === "string" ? children : undefined)}
      className={cn(
        "inline-flex",
        buttonClass(variant, size),
        compact && "max-sm:px-2",
        // An icon alone needs no frame; a soft or primary button keeps its fill, which marks it as the main action.
        compact && variant === "secondary" && "max-sm:border-transparent max-sm:bg-transparent",
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 size={iconSize} className="animate-spin" /> : Icon != null ? <Icon size={iconSize} /> : null}
      {compact ? <span className="max-sm:sr-only">{children}</span> : children}
    </button>
  );
}

export function IconButton({
  label,
  icon: Icon,
  size = "sm",
  className,
  type = "button",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: LucideIcon; size?: "xs" | "sm" }) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md font-sans text-muted transition-colors hover:bg-surface-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50",
        size === "xs" ? "h-6 w-6" : "h-8 w-8",
        className,
      )}
      {...rest}
    >
      <Icon size={size === "xs" ? 13 : 15} />
    </button>
  );
}

export type BadgeTone = "neutral" | "outline" | "accent" | "ok" | "warn" | "danger" | "struct";

const BADGE_TONE: Record<BadgeTone, string> = {
  neutral: "bg-surface-2 text-ink-2",
  outline: "border border-line text-muted",
  accent: "bg-accent-soft text-accent-ink",
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  danger: "bg-danger-soft text-danger",
  struct: "bg-struct-soft text-struct",
};

export function Badge({
  tone = "neutral",
  icon: Icon,
  children,
  className,
  title,
  mono = false,
}: {
  tone?: BadgeTone;
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
  title?: string;
  mono?: boolean;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-5 max-w-full items-center gap-1 truncate rounded px-1.5 text-[11px] font-medium leading-none",
        mono && "font-mono tracking-tight",
        BADGE_TONE[tone],
        className,
      )}
    >
      {Icon != null && <Icon size={10} className="shrink-0" />}
      {/* Its own line height: with the badge's leading-none the clipping box ends at the baseline's line, cutting descenders. */}
      <span className="truncate leading-4">{children}</span>
    </span>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  disabled = false,
  className,
  size = "sm",
  label,
}: {
  value: T;
  options: Array<{ value: T; label: string; icon?: LucideIcon; title?: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
  size?: "xs" | "sm";
  /** Names the group for screen readers when no visible heading does. */
  label?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("inline-flex rounded-md border border-line bg-surface-2 p-0.5", className)}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={option.title}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
              size === "xs" ? "h-6 px-2 text-[11px]" : "h-7 px-2.5 text-xs",
              // The chosen segment reads as chosen at a glance: accent text and a ring, not just a lighter pill.
              active ? "bg-surface text-accent-ink shadow-card ring-1 ring-line-strong" : "text-muted hover:text-ink",
            )}
          >
            {option.icon != null && <option.icon size={size === "xs" ? 11 : 13} />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  children,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center px-6 text-center", className)}>
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 text-muted">
        <Icon size={22} strokeWidth={1.6} />
      </div>
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      {description != null && <p className="mt-1 max-w-md text-sm leading-relaxed text-muted">{description}</p>}
      {children != null && <div className="mt-5">{children}</div>}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-line bg-surface px-1 font-sans text-[10px] font-medium text-muted">
      {children}
    </kbd>
  );
}

export function StatTile({
  label,
  value,
  hint,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  className?: string;
}) {
  return (
    <div className={cn("rounded-md border border-line bg-surface px-3 py-2", className)}>
      <div className="text-[10px] font-medium uppercase tracking-wide text-faint">{label}</div>
      <div className="mt-0.5 font-mono text-sm text-ink" title={hint}>
        {value}
      </div>
    </div>
  );
}

/** Section heading inside a panel: small caps label + optional trailing content. */
export function PanelHeading({
  children,
  trailing,
  className,
}: {
  children: ReactNode;
  trailing?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center justify-between gap-2", className)}>
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{children}</span>
      {trailing}
    </div>
  );
}
