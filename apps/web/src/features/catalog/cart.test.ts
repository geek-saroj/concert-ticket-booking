import { describe, expect, it } from 'vitest';
import type { Tier } from '../../api/types.ts';
import {
  cartFingerprint,
  cartLines,
  cartTotalCents,
  fitToAvailability,
  maxSelectable,
  withQuantity,
} from './cart.ts';

const VIP: Tier = { id: 'vip', name: 'VIP', priceCents: 10_000, totalQuantity: 50 };
const FRONT_ROW: Tier = { id: 'front', name: 'Front Row', priceCents: 5_000, totalQuantity: 150 };
const GA: Tier = { id: 'ga', name: 'General Admission', priceCents: 1_000, totalQuantity: 800 };
const TIERS = [VIP, FRONT_ROW, GA];

describe('maxSelectable', () => {
  it('is limited by the tickets left', () => {
    expect(maxSelectable(3, 8)).toBe(3);
  });

  it('is limited by the per-booking limit', () => {
    expect(maxSelectable(100, 8)).toBe(8);
  });

  it('is zero for a sold-out tier', () => {
    expect(maxSelectable(0, 8)).toBe(0);
  });
});

describe('withQuantity', () => {
  it('sets the quantity of a tier without changing the original selection', () => {
    const before = { vip: 1 };

    const after = withQuantity(before, 'ga', 3);

    expect(after).toEqual({ vip: 1, ga: 3 });
    expect(before).toEqual({ vip: 1 });
  });

  it('drops a tier whose quantity becomes zero', () => {
    expect(withQuantity({ vip: 1, ga: 3 }, 'ga', 0)).toEqual({ vip: 1 });
  });
});

describe('fitToAvailability', () => {
  const available = new Map([
    ['vip', 2],
    ['front', 0],
    ['ga', 100],
  ]);

  it('reduces a selection that exceeds the tickets left', () => {
    expect(fitToAvailability({ vip: 5 }, available, 8)).toEqual({ vip: 2 });
  });

  it('removes a tier that has sold out', () => {
    expect(fitToAvailability({ front: 2, ga: 1 }, available, 8)).toEqual({ ga: 1 });
  });

  it('applies the per-booking limit', () => {
    expect(fitToAvailability({ ga: 12 }, available, 8)).toEqual({ ga: 8 });
  });

  it('leaves a selection that still fits untouched', () => {
    expect(fitToAvailability({ vip: 2, ga: 4 }, available, 8)).toEqual({ vip: 2, ga: 4 });
  });

  it('treats a tier with unknown availability as unavailable', () => {
    expect(fitToAvailability({ vip: 1 }, new Map(), 8)).toEqual({});
  });
});

describe('cartLines', () => {
  it('lists the selected tiers in catalog order with their line totals', () => {
    expect(cartLines(TIERS, { ga: 3, vip: 2 })).toEqual([
      {
        tierId: 'vip',
        tierName: 'VIP',
        quantity: 2,
        unitPriceCents: 10_000,
        lineTotalCents: 20_000,
      },
      {
        tierId: 'ga',
        tierName: 'General Admission',
        quantity: 3,
        unitPriceCents: 1_000,
        lineTotalCents: 3_000,
      },
    ]);
  });

  it('is empty when nothing is selected', () => {
    expect(cartLines(TIERS, {})).toEqual([]);
  });
});

describe('cartTotalCents', () => {
  it('adds up the line totals', () => {
    expect(cartTotalCents(cartLines(TIERS, { vip: 2, front: 1, ga: 3 }))).toBe(28_000);
  });

  it('is zero for an empty cart', () => {
    expect(cartTotalCents([])).toBe(0);
  });
});

describe('cartFingerprint', () => {
  it('is the same for the same selection', () => {
    expect(cartFingerprint('event', cartLines(TIERS, { vip: 2, ga: 1 }))).toBe(
      cartFingerprint('event', cartLines(TIERS, { ga: 1, vip: 2 })),
    );
  });

  it('changes when a quantity or the concert changes', () => {
    const base = cartFingerprint('event', cartLines(TIERS, { vip: 2 }));

    expect(cartFingerprint('event', cartLines(TIERS, { vip: 3 }))).not.toBe(base);
    expect(cartFingerprint('other', cartLines(TIERS, { vip: 2 }))).not.toBe(base);
  });
});
