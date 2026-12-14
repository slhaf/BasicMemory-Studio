import React, { useEffect } from 'react';
import { X, AlertCircle, CheckCircle2, Info, AlertTriangle, Loader2 } from 'lucide-react';
import { translate } from '../../i18n';
import { useWorkbenchStore } from '../../store/workbench';

export function Button({
  variant = 'secondary',
  size = 'sm',
  className = '',
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'xs' | 'sm' | 'md';
}) {
  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out active:scale-[0.98] disabled:opacity-45 disabled:pointer-events-none cursor-pointer select-none whitespace-nowrap';

  const sizes: Record<string, string> = {
    xs: 'h-6.5 px-2.5 text-[11.5px]',
    sm: 'h-7.5 px-3 text-[12.5px]',
    md: 'h-8.5 px-3.5 text-[13px]',
  };

  const variants: Record<string, string> = {
    primary:
      'bg-[var(--vermilion)] text-white hover:bg-[var(--vermilion-hover)] border border-transparent shadow-xs',
    secondary:
      'bg-[var(--parchment-elevated)] text-[var(--ink-primary)] border border-[var(--hairline-strong)] hover:bg-[var(--parchment-rail)] shadow-[0_1px_1px_rgba(15,23,42,0.03)]',
    ghost:
      'bg-transparent text-[var(--ink-secondary)] border border-transparent hover:bg-[var(--parchment-hover)] hover:text-[var(--ink-primary)]',
    danger:
      'bg-[var(--crimson-soft)] text-[var(--crimson)] border border-[var(--crimson)]/20 hover:bg-[var(--crimson)] hover:text-white',
  };

  return (
    <button
      type={props.type ?? 'button'}
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Input({
  className = '',
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`h-8.5 w-full rounded-lg bg-[var(--parchment-inset)] px-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] border border-[var(--hairline)] focus:outline-none focus:border-[var(--vermilion)] focus:bg-[var(--parchment-elevated)] focus:ring-2 focus:ring-[var(--vermilion-soft)] transition-all ${className}`}
      {...props}
    />
  );
}

export function TextArea({
  className = '',
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={`w-full rounded-lg bg-[var(--parchment-inset)] p-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] border border-[var(--hairline)] focus:outline-none focus:border-[var(--vermilion)] focus:bg-[var(--parchment-elevated)] focus:ring-2 focus:ring-[var(--vermilion-soft)] transition-all ${className}`}
      {...props}
    />
  );
}

export function Select({
  className = '',
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`h-8.5 rounded-lg bg-[var(--parchment-inset)] px-2.5 text-[12.5px] text-[var(--ink-primary)] border border-[var(--hairline)] focus:outline-none focus:border-[var(--vermilion)] focus:ring-2 focus:ring-[var(--vermilion-soft)] cursor-pointer transition-all ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}

export function Badge({
  tone = 'neutral',
  className = '',
  children,
}: {
  tone?: 'neutral' | 'accent' | 'sage' | 'amber' | 'crimson' | 'cobalt';
  className?: string;
  children: React.ReactNode;
}) {
  const tones: Record<string, string> = {
    neutral:
      'bg-[var(--parchment-inset)] text-[var(--ink-secondary)] border-transparent',
    accent:
      'bg-[var(--vermilion-soft)] text-[var(--vermilion)] border-transparent',
    sage: 'bg-[var(--sage-soft)] text-[var(--sage)] border-transparent',
    amber: 'bg-[var(--amber-soft)] text-[var(--amber)] border-transparent',
    crimson: 'bg-[var(--crimson-soft)] text-[var(--crimson)] border-transparent',
    cobalt: 'bg-[var(--cobalt-soft)] text-[var(--cobalt)] border-transparent',
  };

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-tight tabular-nums ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  widthClass = 'max-w-lg',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  widthClass?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[3px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${widthClass} rounded-xl bg-[var(--parchment-elevated)] border border-[var(--hairline-strong)] shadow-[var(--shadow-popover)] overflow-hidden flex flex-col max-h-[88vh]`}
      >
        <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-[var(--hairline)]">
          <div>
            <h2 className="text-[14.5px] font-semibold text-[var(--ink-primary)] m-0">
              {title}
            </h2>
            {subtitle && (
              <p className="text-[12px] text-[var(--ink-tertiary)] mt-0.5 mb-0">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-1 rounded-[4px] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] hover:bg-[var(--parchment-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center px-6 py-12 max-w-md mx-auto">
      {icon && (
        <div className="mb-3 text-[var(--ink-muted)] opacity-85">{icon}</div>
      )}
      <div className="text-[14px] font-medium text-[var(--ink-primary)]">
        {title}
      </div>
      {description && (
        <p className="text-[12.5px] text-[var(--ink-tertiary)] mt-1.5 mb-0 leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="inline-flex items-center gap-2 text-[12.5px] text-[var(--ink-tertiary)]">
      <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--vermilion)]" />
      {label && <span>{label}</span>}
    </div>
  );
}

export function ToastStack() {
  const toasts = useWorkbenchStore((s) => s.toasts);
  const dismissToast = useWorkbenchStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)] pointer-events-none">
      {toasts.map((t) => {
        const Icon =
          t.kind === 'success'
            ? CheckCircle2
            : t.kind === 'error'
              ? AlertCircle
              : t.kind === 'warning'
                ? AlertTriangle
                : Info;
        const color =
          t.kind === 'success'
            ? 'text-[var(--sage)]'
            : t.kind === 'error'
              ? 'text-[var(--crimson)]'
              : t.kind === 'warning'
                ? 'text-[var(--amber)]'
                : 'text-[var(--cobalt)]';

        return (
          <div
            key={t.id}
            className="pointer-events-auto flex items-start gap-2.5 rounded-[7px] bg-[var(--parchment-elevated)] border border-[var(--hairline-strong)] shadow-[var(--shadow-popover)] px-3 py-2.5 text-[12.5px]"
          >
            <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${color}`} />
            <div className="min-w-0 flex-1">
              <div className="font-medium text-[var(--ink-primary)]">
                {t.title}
              </div>
              {t.detail && (
                <div className="text-[11.5px] text-[var(--ink-tertiary)] mt-0.5 break-words">
                  {t.detail}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const locale = useWorkbenchStore.getState().locale;
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return translate(locale, 'common.justNow');
  if (diffSec < 3600) {
    return translate(locale, 'common.minutesAgo', {
      n: Math.floor(diffSec / 60),
    });
  }
  if (diffSec < 86400) {
    return translate(locale, 'common.hoursAgo', {
      n: Math.floor(diffSec / 3600),
    });
  }
  if (diffSec < 86400 * 30) {
    return translate(locale, 'common.daysAgo', {
      n: Math.floor(diffSec / 86400),
    });
  }
  return date.toISOString().slice(0, 10);
}
