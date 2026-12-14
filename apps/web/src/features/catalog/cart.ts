import type { Tier } from '../../api/types.ts';

/** Selected quantity per tier id. Tiers with nothing selected are absent. */
export type Quantities = Readonly<Record<string, number>>;

export interface CartLine {
  tierId: string;
  tierName: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

/** The most tickets of a tier that can be selected right now. */
export function maxSelectable(available: number, maxPerTier: number): number {
  return Math.max(0, Math.min(available, maxPerTier));
}

export function withQuantity(quantities: Quantities, tierId: string, quantity: number): Quantities {
  const { [tierId]: _previous, ...others } = quantities;
  return quantity > 0 ? { ...others, [tierId]: quantity } : others;
}

/**
 * Trims a selection to what can still be bought. Stock can shrink while the
 * buyer is choosing, so the cart is always shown fitted to the latest availability.
 */
export function fitToAvailability(
  quantities: Quantities,
  available: ReadonlyMap<string, number>,
  maxPerTier: number,
): Quantities {
  let fitted: Quantities = {};
  for (const [tierId, quantity] of Object.entries(quantities)) {
    const limit = maxSelectable(available.get(tierId) ?? 0, maxPerTier);
    fitted = withQuantity(fitted, tierId, Math.min(quantity, limit));
  }
  return fitted;
}

export function cartLines(tiers: readonly Tier[], quantities: Quantities): CartLine[] {
  return tiers.flatMap((tier) => {
    const quantity = quantities[tier.id] ?? 0;
    return quantity > 0
      ? [
          {
            tierId: tier.id,
            tierName: tier.name,
            quantity,
            unitPriceCents: tier.priceCents,
            lineTotalCents: quantity * tier.priceCents,
          },
        ]
      : [];
  });
}

export function cartTotalCents(lines: readonly CartLine[]): number {
  return lines.reduce((total, line) => total + line.lineTotalCents, 0);
}

/** Identifies what is being ordered, so one order keeps one idempotency key across retries. */
export function cartFingerprint(eventId: string, lines: readonly CartLine[]): string {
  const items = lines
    .map((line) => `${line.tierId}:${line.quantity}`)
    .sort()
    .join(',');
  return `${eventId}|${items}`;
}
