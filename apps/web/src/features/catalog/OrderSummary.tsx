import type { ReactNode } from 'react';
import { Button } from '../../components/ui/Button.tsx';
import { formatMoney } from '../../lib/format.ts';
import type { CartLine } from './cart.ts';

interface OrderSummaryProps {
  lines: CartLine[];
  totalCents: number;
  /** Notices and errors, shown above the action. */
  children?: ReactNode;
  reserving: boolean;
  onReserve: () => void;
}

export function OrderSummary({
  lines,
  totalCents,
  children,
  reserving,
  onReserve,
}: OrderSummaryProps) {
  return (
    <section
      aria-label="Your order"
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:sticky lg:top-24"
    >
      <h2 className="text-lg font-semibold text-slate-900">Your order</h2>

      {lines.length === 0 ? (
        <p className="mt-3 text-sm text-slate-600">Choose your tickets to get started.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100 text-sm">
          {lines.map((line) => (
            <li key={line.tierId} className="flex justify-between gap-4 py-2">
              <span className="text-slate-700">
                {line.quantity} × {line.tierName}
              </span>
              <span className="font-medium tabular-nums text-slate-900">
                {formatMoney(line.lineTotalCents)}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 flex items-baseline justify-between border-t border-slate-200 pt-4">
        <span className="text-sm font-medium text-slate-600">Total</span>
        <span className="text-2xl font-semibold tabular-nums text-slate-900">
          {formatMoney(totalCents)}
        </span>
      </div>

      {children && <div className="mt-4 space-y-3">{children}</div>}

      <Button
        className="mt-4 w-full"
        disabled={lines.length === 0}
        busy={reserving}
        onClick={onReserve}
      >
        Reserve tickets
      </Button>
      <p className="mt-3 text-xs text-slate-500">
        Your tickets are held for a few minutes while you pay. Prices are in US dollars.
      </p>
    </section>
  );
}
