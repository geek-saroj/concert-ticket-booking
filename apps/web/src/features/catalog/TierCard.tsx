import { useId } from 'react';
import type { Tier } from '../../api/types.ts';
import { Badge } from '../../components/ui/Badge.tsx';
import { QuantityStepper } from '../../components/ui/QuantityStepper.tsx';
import { formatMoney } from '../../lib/format.ts';

const LOW_STOCK_THRESHOLD = 10;

interface TierCardProps {
  tier: Tier;
  /** Tickets left, or undefined while availability is still loading. */
  available: number | undefined;
  quantity: number;
  /** The most tickets of this tier the buyer may select right now. */
  max: number;
  onQuantityChange: (quantity: number) => void;
}

export function TierCard({ tier, available, quantity, max, onQuantityChange }: TierCardProps) {
  const headingId = useId();
  const soldOut = available === 0;

  return (
    <article
      aria-labelledby={headingId}
      className={`flex items-center justify-between gap-4 rounded-2xl border bg-white p-5 shadow-sm transition ${
        quantity > 0 ? 'border-indigo-400 ring-1 ring-indigo-400' : 'border-slate-200'
      } ${soldOut ? 'opacity-60' : ''}`}
    >
      <div className="min-w-0">
        <h3 id={headingId} className="text-lg font-semibold text-slate-900">
          {tier.name}
        </h3>
        <p className="mt-1 text-slate-600">
          <span className="text-xl font-semibold text-slate-900">
            {formatMoney(tier.priceCents)}
          </span>{' '}
          <span className="whitespace-nowrap">per ticket</span>
        </p>
        <div className="mt-2">
          <AvailabilityBadge available={available} />
        </div>
      </div>
      <QuantityStepper label={tier.name} value={quantity} max={max} onChange={onQuantityChange} />
    </article>
  );
}

function AvailabilityBadge({ available }: { available: number | undefined }) {
  if (available === undefined) {
    return <Badge>Checking availability…</Badge>;
  }
  if (available === 0) {
    return <Badge tone="danger">Sold out</Badge>;
  }
  if (available <= LOW_STOCK_THRESHOLD) {
    return <Badge tone="warning">Only {available} left</Badge>;
  }
  return <Badge tone="success">{available} available</Badge>;
}
