import type { Booking } from '../../api/types.ts';
import { formatMoney } from '../../lib/format.ts';

/** The tickets in a booking, at the prices they were booked at. */
export function BookingSummary({ booking }: { booking: Booking }) {
  return (
    <div>
      <ul className="divide-y divide-slate-100 text-sm">
        {booking.items.map((item) => (
          <li key={item.tierId} className="flex justify-between gap-4 py-2">
            <span className="text-slate-700">
              {item.quantity} × {item.tierName}
            </span>
            <span className="font-medium tabular-nums text-slate-900">
              {formatMoney(item.quantity * item.unitPriceCents)}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-baseline justify-between border-t border-slate-200 pt-3">
        <span className="text-sm font-medium text-slate-600">Total</span>
        <span className="text-xl font-semibold tabular-nums text-slate-900">
          {formatMoney(booking.totalCents)}
        </span>
      </div>
    </div>
  );
}
