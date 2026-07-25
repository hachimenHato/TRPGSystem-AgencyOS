import React from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  RefreshCw
} from 'lucide-react';

export function SystemButton({
  children,
  tone = 'default',
  compact = false,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: 'default' | 'primary' | 'danger';
  compact?: boolean;
}) {
  return (
    <button
      {...props}
      className={`sys-button tone-${tone}${compact ? ' compact' : ''}${props.className ? ` ${props.className}` : ''}`}
    >
      {children}
    </button>
  );
}

export function IconButton({
  label,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      {...props}
      type={props.type || 'button'}
      className={`icon-button${props.className ? ` ${props.className}` : ''}`}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  );
}

export function WindowPanel({
  title,
  code,
  children,
  className = ''
}: {
  title: string;
  code?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`window-panel ${className}`}>
      <header className="window-panel-title">
        <span>{title}</span>
        {code ? <small>{code}</small> : null}
      </header>
      <div className="window-panel-body">{children}</div>
    </section>
  );
}

export function Readout({
  label,
  value,
  detail,
  tone = 'neutral'
}: {
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
  tone?: 'neutral' | 'red' | 'blue' | 'gold';
}) {
  return (
    <div className={`readout tone-${tone}`}>
      <span>{label}</span>
      <strong>{value || '—'}</strong>
      {detail ? <small>{detail}</small> : null}
    </div>
  );
}

export function LabeledField({
  label,
  hint,
  children
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="labeled-field">
      <span className="labeled-field-name">{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function Stepper({
  label,
  value,
  minimum = 0,
  maximum = 99,
  disabled = false,
  onChange
}: {
  label: string;
  value: number;
  minimum?: number;
  maximum?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className="stepper">
      <span>{label}</span>
      <div>
        <IconButton label={`降低${label}`} disabled={disabled || value <= minimum} onClick={() => onChange(value - 1)}>
          <Minus size={14} />
        </IconButton>
        <output>{value}</output>
        <IconButton label={`提高${label}`} disabled={disabled || value >= maximum} onClick={() => onChange(value + 1)}>
          <Plus size={14} />
        </IconButton>
      </div>
    </div>
  );
}

export function StatusMessage({
  kind,
  children,
  action
}: {
  kind: 'loading' | 'error' | 'success' | 'info';
  children: React.ReactNode;
  action?: () => void;
}) {
  return (
    <div className={`status-message ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {kind === 'error' ? <AlertTriangle size={18} /> : kind === 'success' ? <Check size={18} /> : <RefreshCw size={18} />}
      <span>{children}</span>
      {action ? (
        <SystemButton compact onClick={action}>
          重试
        </SystemButton>
      ) : null}
    </div>
  );
}

export function Pager({
  page,
  pages,
  onPage
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  return (
    <div className="pager">
      <IconButton label="上一页" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        <ChevronLeft size={16} />
      </IconButton>
      <span>{page} / {Math.max(1, pages)}</span>
      <IconButton label="下一页" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        <ChevronRight size={16} />
      </IconButton>
    </div>
  );
}
