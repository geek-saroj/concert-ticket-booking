import type { ReactNode } from 'react';

type AlertTone = 'error' | 'warning' | 'success' | 'info';

const TONES: Record<AlertTone, string> = {
  error: 'border-rose-200 bg-rose-50 text-rose-900',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  info: 'border-indigo-200 bg-indigo-50 text-indigo-900',
};

interface AlertProps {
  tone: AlertTone;
  title: string;
  children?: ReactNode;
}

/** Errors and warnings interrupt a screen reader (`alert`); the rest are announced politely (`status`). */
export function Alert({ tone, title, children }: AlertProps) {
  const role = tone === 'error' || tone === 'warning' ? 'alert' : 'status';
  return (
    <div role={role} className={`rounded-xl border px-4 py-3 text-sm ${TONES[tone]}`}>
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-1 space-y-1">{children}</div>}
    </div>
  );
}
