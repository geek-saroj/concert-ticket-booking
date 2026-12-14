import { describe, expect, it } from 'vitest';
import { requestFingerprint } from './request-fingerprint.js';

const EVENT = '11111111-1111-4111-8111-111111111111';
const VIP = '11111111-1111-4111-8111-000000000001';
const GA = '11111111-1111-4111-8111-000000000003';

describe('requestFingerprint', () => {
  it('is the same for the same order', () => {
    const order = [{ tierId: VIP, quantity: 2 }];

    expect(requestFingerprint(EVENT, order)).toBe(requestFingerprint(EVENT, [...order]));
  });

  it('does not depend on the order in which the tiers are listed', () => {
    const vipFirst = [
      { tierId: VIP, quantity: 2 },
      { tierId: GA, quantity: 1 },
    ];
    const gaFirst = [
      { tierId: GA, quantity: 1 },
      { tierId: VIP, quantity: 2 },
    ];

    expect(requestFingerprint(EVENT, vipFirst)).toBe(requestFingerprint(EVENT, gaFirst));
  });

  it('changes when a quantity changes', () => {
    expect(requestFingerprint(EVENT, [{ tierId: VIP, quantity: 2 }])).not.toBe(
      requestFingerprint(EVENT, [{ tierId: VIP, quantity: 3 }]),
    );
  });

  it('changes when a tier changes', () => {
    expect(requestFingerprint(EVENT, [{ tierId: VIP, quantity: 2 }])).not.toBe(
      requestFingerprint(EVENT, [{ tierId: GA, quantity: 2 }]),
    );
  });

  it('changes when the concert changes', () => {
    const otherEvent = '22222222-2222-4222-8222-222222222222';

    expect(requestFingerprint(EVENT, [{ tierId: VIP, quantity: 2 }])).not.toBe(
      requestFingerprint(otherEvent, [{ tierId: VIP, quantity: 2 }]),
    );
  });

  it('does not confuse quantities split differently across tiers', () => {
    const elevenAndOne = [
      { tierId: VIP, quantity: 11 },
      { tierId: GA, quantity: 1 },
    ];
    const oneAndEleven = [
      { tierId: VIP, quantity: 1 },
      { tierId: GA, quantity: 11 },
    ];

    expect(requestFingerprint(EVENT, elevenAndOne)).not.toBe(
      requestFingerprint(EVENT, oneAndEleven),
    );
  });
});
