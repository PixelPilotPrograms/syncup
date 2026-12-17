import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Music2, X, type LucideIcon } from 'lucide-react';
import { artworkGradient, cn, roomTheme } from '../lib/format';

export function Logo({ compact = false, size = 'md', className }: { compact?: boolean; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const iconSize = size === 'lg' ? 44 : size === 'sm' ? 28 : 36;
  const textSize = size === 'lg' ? 'text-2xl' : size === 'sm' ? 'text-base' : 'text-xl';
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <span
        className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[30%] shadow-glow"
        style={{ width: iconSize, height: iconSize, background: 'linear-gradient(135deg, #8B5CF6 0%, #6D5CF6 45%, #3B82F6 100%)' }}
        aria-hidden="true"
      >
        <span className="absolute inset-0 opacity-40" style={{ background: 'radial-gradient(circle at 25% 15%, #fff 0%, transparent 45%)' }} />
        <span className="relative flex items-end gap-[2.5px]">
          {[0.48, 0.95, 0.68, 0.82].map((h, i) => (
            <span key={i} className="block rounded-full bg-white" style={{ width: Math.max(2, iconSize * 0.085), height: iconSize * 0.52 * h }} />
          ))}
        </span>
      </span>
      {!compact && (
        <span className={cn('font-display font-bold tracking-tight text-[var(--text)]', textSize)}>
          Sync<span className="gradient-text">Up</span>
        </span>
      )}
    </span>
  );
}

type AvatarUser = { username: string; avatarColor: string; avatarEmoji: string; avatarUrl?: string | null };

const AVATAR_SIZES = { xs: 22, sm: 30, md: 38, lg: 48, xl: 72, '2xl': 104 } as const;

export function Avatar({
  user,
  size = 'md',
  online,
  className,
  ring = false,
}: {
  user: AvatarUser;
  size?: keyof typeof AVATAR_SIZES;
  online?: boolean;
  className?: string;
  ring?: boolean;
}) {
  const px = AVATAR_SIZES[size];
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [user.avatarUrl]);
  const style: CSSProperties = {
    width: px,
    height: px,
    fontSize: Math.round(px * 0.46),
    background: user.avatarUrl && !broken ? '#1c1c2b' : `linear-gradient(140deg, ${user.avatarColor} 0%, color-mix(in srgb, ${user.avatarColor} 55%, #09090F) 100%)`,
  };
  return (
    <span className={cn('relative inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white', ring && 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg)]', className)} style={style} title={user.username}>
      {user.avatarUrl && !broken ? (
        <img src={user.avatarUrl} alt="" className="h-full w-full rounded-full object-cover" onError={() => setBroken(true)} />
      ) : (
        <span aria-hidden="true">{user.avatarEmoji || '🎧'}</span>
      )}
      {online !== undefined && (
        <span
          className={cn('absolute bottom-0 right-0 rounded-full border-2 border-[var(--bg)]', online ? 'bg-emerald-400' : 'bg-slate-500')}
          style={{ width: Math.max(8, px * 0.28), height: Math.max(8, px * 0.28) }}
          title={online ? 'Online' : 'Offline'}
        />
      )}
    </span>
  );
}

export function Artwork({
  url,
  seed,
  title,
  trackId,
  theme,
  className,
  rounded = 'rounded-2xl',
  showIcon = true,
}: {
  url?: string | null;
  seed?: string;
  title?: string;
  trackId?: number;
  theme?: string;
  className?: string;
  rounded?: string;
  showIcon?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  const seedText = seed || (trackId ? `track-${trackId}` : title || 'SyncUp');
  const art = artworkGradient(seedText);
  const rt = roomTheme(theme);
  const background = theme ? `linear-gradient(140deg, ${rt.swatch.replace('linear-gradient(135deg, ', '').replace(')', '')})` : art.palette ? `radial-gradient(circle at 20% 15%, ${art.palette[0]} 0%, transparent 55%), radial-gradient(circle at 85% 85%, ${art.palette[1]} 0%, transparent 55%), linear-gradient(145deg, ${art.palette[2]}, #09090F)` : art.background;
  return (
    <div className={cn('relative aspect-square shrink-0 overflow-hidden bg-[#12121C]', rounded, className)} style={{ background }}>
      {url && !broken ? (
        <img src={url} alt={title ? `${title} album artwork` : 'Album artwork'} loading="lazy" className="h-full w-full object-cover" onError={() => setBroken(true)} />
      ) : (
        <>
          <div className="absolute inset-0 opacity-70" style={{ background: 'radial-gradient(circle at 20% 15%, rgba(255,255,255,0.22) 0%, transparent 42%)' }} />
          <div className="absolute -right-[18%] -top-[18%] h-[65%] w-[65%] rounded-full border border-white/20 bg-white/5" />
          <div className="absolute -bottom-[28%] -left-[22%] h-[80%] w-[80%] rounded-full border border-white/15 bg-black/20" />
          <div className="absolute right-[14%] top-[14%] h-[16%] w-[16%] rounded-full bg-white/25 blur-[1px]" />
          {showIcon && (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="flex h-[34%] w-[34%] items-center justify-center rounded-2xl border border-white/20 bg-black/25 backdrop-blur-md">
                <Music2 className="h-[55%] w-[55%] text-white/90" strokeWidth={2.2} />
              </div>
            </div>
          )}
        </>
      )}
      <span className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-white/10" />
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-45',
        checked ? 'border-violet-400/60 bg-gradient-to-r from-violet-500 to-blue-500' : 'border-[var(--line)] bg-[var(--card-2)]',
      )}
    >
      <span className={cn('block h-4 w-4 rounded-full bg-white shadow transition-transform duration-200', checked ? 'translate-x-[22px]' : 'translate-x-[3px]')} />
    </button>
  );
}

export function Range({
  value,
  min,
  max,
  step = 1,
  onChange,
  className,
  green,
  disabled,
  ariaLabel,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  className?: string;
  green?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const pct = max === min ? 0 : Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return (
    <input
      type="range"
      className={cn('range', green && 'green', className)}
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(e) => onChange(Number(e.target.value))}
      style={{ '--val': `${pct}%` } as CSSProperties}
    />
  );
}

export function VerticalSlider({
  value,
  min,
  max,
  step = 0.1,
  onChange,
  label,
  display,
  disabled,
  accent = 'violet',
  onReset,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  label: string;
  display: string;
  disabled?: boolean;
  accent?: 'violet' | 'blue' | 'pink' | 'green' | 'amber';
  onReset?: () => void;
}) {
  const pct = max === min ? 0 : Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  const pctStyle = `${pct}%`;
  const colors: Record<string, [string, string]> = {
    violet: ['#8B5CF6', '#C084FC'],
    blue: ['#3B82F6', '#60A5FA'],
    pink: ['#EC4899', '#F472B6'],
    green: ['#22C55E', '#4ADE80'],
    amber: ['#F59E0B', '#FBBF24'],
  };
  const [c1, c2] = colors[accent];
  return (
    <div className="flex select-none flex-col items-center gap-1.5" title={onReset ? 'Double-click to reset' : undefined}>
      <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">{label}</span>
      <div className="relative h-[132px] w-9">
        <div className="absolute left-1/2 top-0 h-full w-1.5 -translate-x-1/2 rounded-full bg-[var(--card-2)]" />
        <div
          className="absolute bottom-0 left-1/2 w-1.5 -translate-x-1/2 rounded-full"
          style={{ height: pctStyle, background: `linear-gradient(to top, ${c1}, ${c2})`, boxShadow: `0 0 12px ${c1}66` }}
        />
        <div className="absolute inset-x-0 top-1/2 h-px bg-[var(--line)]" />
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          onDoubleClick={() => onReset?.()}
          className="range absolute left-1/2 top-1/2 h-6 w-[120px] origin-center -translate-x-1/2 -translate-y-1/2 -rotate-90 disabled:cursor-not-allowed"
          style={{ '--val': pctStyle } as CSSProperties}
        />
      </div>
      <span className="min-w-[42px] rounded-md bg-[var(--card-2)] px-1.5 py-0.5 text-center font-mono text-[10px] text-[var(--text-2)]">{display}</span>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  wide,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  wide?: boolean;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Close dialog" className="absolute inset-0 bg-black/65 backdrop-blur-sm" onClick={onClose} />
      <div className={cn('glass relative z-10 flex max-h-[92vh] w-full animate-slide-up flex-col overflow-hidden rounded-t-4xl border shadow-lift sm:rounded-4xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')} style={{ borderColor: 'var(--line-strong)', background: 'var(--panel)' }}>
        <div className="flex items-start justify-between gap-4 border-b px-6 py-5" style={{ borderColor: 'var(--line)' }}>
          <div>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-[var(--text-2)]">{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn -mr-2 -mt-1" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t px-6 py-4" style={{ borderColor: 'var(--line)' }}>{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Spinner({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cn('inline-block animate-spin rounded-full border-2 border-current border-t-transparent', className)}
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
}

export function PageLoading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-[var(--text-2)]">
      <Spinner size={26} className="text-violet-400" />
      <p className="text-sm">{label}</p>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center rounded-3xl border border-dashed px-6 py-12 text-center', className)} style={{ borderColor: 'var(--line-strong)', background: 'color-mix(in srgb, var(--card) 45%, transparent)' }}>
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-violet-400/20 bg-violet-500/10 text-violet-300">
        <Icon size={24} />
      </div>
      <h3 className="font-display text-base font-semibold text-[var(--text)]">{title}</h3>
      {description && <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-[var(--text-2)]">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function PageHeader({ eyebrow, title, subtitle, actions }: { eyebrow?: string; title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow && <p className="eyebrow mb-1.5">{eyebrow}</p>}
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text)] sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1.5 max-w-2xl text-sm text-[var(--text-2)]">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SectionHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div>
        <h2 className="font-display text-lg font-semibold text-[var(--text)]">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-[var(--text-2)]">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function OfflineBadge({ className }: { className?: string }) {
  return (
    <span className={cn('chip', className)} title="Core features run on your local network without the internet.">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
      Local-first
    </span>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger,
  onConfirm,
  onCancel,
  busy,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={cn('btn', danger ? 'btn-danger' : 'btn-primary')} onClick={onConfirm} disabled={busy}>
            {busy ? <Spinner size={15} /> : null}
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-[var(--text-2)]">{message}</p>
    </Modal>
  );
}
