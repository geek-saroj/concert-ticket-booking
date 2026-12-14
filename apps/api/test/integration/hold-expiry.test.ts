import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { idempotencyKeys } from '../../src/infrastructure/database/schema.js';
import { BookingService } from '../../src/modules/bookings/booking.service.js';
import type { BookingView } from '../../src/modules/bookings/booking.types.js';
import { HoldExpiryJob } from '../../src/modules/bookings/hold-expiry.job.js';
import { CatalogService } from '../../src/modules/catalog/catalog.service.js';
import {
  ALICE,
  errorCodes,
  lapseHold,
  race,
  reserveCommand,
  storedStatus,
} from '../support/bookings.js';
import type { Fixture } from '../support/fixtures.js';
import { assertStockInvariant, availableStock } from '../support/invariants.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

describe('expiring holds', () => {
  let testApp: TestApp;
  let bookings: BookingService;
  let expiry: HoldExpiryJob;
  let fixture: Fixture;

  beforeAll(async () => {
    testApp = await createTestApp();
    bookings = testApp.app.get(BookingService);
    expiry = testApp.app.get(HoldExpiryJob);
  });

  afterAll(async () => {
    await testApp.close();
  });

  beforeEach(async () => {
    fixture = await testApp.reset({ ga: 40 });
  });

  afterEach(async () => {
    await assertStockInvariant(testApp.db);
  });

  const hold = async (quantity = 1, userId = ALICE): Promise<BookingView> => {
    const { booking } = await bookings.reserve(
      reserveCommand(fixture, { ga: quantity }, { userId }),
    );
    return booking;
  };
  const overdueHold = async (quantity = 1): Promise<BookingView> => {
    const booking = await hold(quantity);
    await lapseHold(testApp.db, booking.id);
    return booking;
  };
  const gaStock = () => availableStock(testApp.db, fixture.tiers.ga.id);

  it('marks overdue holds EXPIRED and puts their tickets back on sale', async () => {
    const booking = await overdueHold(3);
    expect(await gaStock()).toBe(37);

    const expired = await expiry.expireOverdueHolds();

    expect(expired).toBe(1);
    expect(await storedStatus(testApp.db, booking.id)).toBe('EXPIRED');
    expect(await gaStock()).toBe(40);
  });

  it('leaves holds that are still running untouched', async () => {
    const live = await hold(2);
    await overdueHold(1);

    await expiry.expireOverdueHolds();

    expect(await storedStatus(testApp.db, live.id)).toBe('PENDING');
    expect(await gaStock()).toBe(38);
  });

  it('works through a backlog in batches of the given size', async () => {
    for (let index = 0; index < 5; index += 1) {
      await overdueHold();
    }

    expect(await expiry.expireOverdueHolds(2)).toBe(2);
    expect(await expiry.expireOverdueHolds(2)).toBe(2);
    expect(await expiry.expireOverdueHolds(2)).toBe(1);
    expect(await expiry.expireOverdueHolds(2)).toBe(0);
    expect(await gaStock()).toBe(40);
  });

  it('releases every hold exactly once when two sweeps run at the same time', async () => {
    for (let index = 0; index < 20; index += 1) {
      await overdueHold();
    }
    expect(await gaStock()).toBe(20);

    const counts = await Promise.all([
      expiry.expireOverdueHolds(),
      expiry.expireOverdueHolds(),
      expiry.expireOverdueHolds(),
    ]);
    const leftover = await expiry.expireOverdueHolds();

    expect(counts.reduce((total, count) => total + count, 0) + leftover).toBe(20);
    expect(await gaStock()).toBe(40);
  });

  it('releases the tickets exactly once when a cancellation races a sweep', async () => {
    const booking = await overdueHold(4);

    const { lost } = await race<unknown>([
      bookings.cancel(ALICE, booking.id),
      expiry.expireOverdueHolds(),
    ]);

    // Whichever commits first decides the status; a cancellation that loses is told so.
    const status = await storedStatus(testApp.db, booking.id);
    expect(['CANCELLED', 'EXPIRED']).toContain(status);
    expect(errorCodes(lost)).toEqual(status === 'EXPIRED' ? ['BOOKING_NOT_CANCELLABLE'] : []);
    expect(await gaStock()).toBe(40);
  });

  it('reports an overdue hold as EXPIRED even before a sweep has processed it', async () => {
    const booking = await overdueHold();

    const read = await bookings.getBooking(ALICE, booking.id);

    expect(read.status).toBe('EXPIRED');
    expect(await storedStatus(testApp.db, booking.id)).toBe('PENDING');
    await expiry.expireOverdueHolds();
  });

  it('refreshes cached availability when holds expire', async () => {
    const catalog = testApp.app.get(CatalogService);
    await overdueHold(5);
    const cachedGa = async () =>
      (await catalog.getAvailability(fixture.eventId)).tiers[2]?.availableQuantity;
    expect(await cachedGa()).toBe(35);

    await expiry.expireOverdueHolds();

    expect(await cachedGa()).toBe(40);
  });

  it('purges idempotency keys older than 24 hours and keeps recent ones', async () => {
    const recent = await hold();
    const oldKey = randomUUID();
    await testApp.db.insert(idempotencyKeys).values({
      userId: ALICE,
      key: oldKey,
      requestHash: 'old',
      bookingId: recent.id,
      createdAt: sql`now() - interval '25 hours'`,
    });

    const purged = await expiry.purgeOldIdempotencyKeys();

    expect(purged).toBe(1);
    const remaining = await testApp.db.select({ key: idempotencyKeys.key }).from(idempotencyKeys);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.key).not.toBe(oldKey);
  });

  it('runs on its own timer when a sweep interval is configured', async () => {
    const withTimer = await createTestApp({ env: { HOLD_SWEEP_INTERVAL_MS: 50 } });
    const booking = await overdueHold(2);

    await vi.waitFor(
      async () => {
        expect(await storedStatus(testApp.db, booking.id)).toBe('EXPIRED');
      },
      { timeout: 3_000, interval: 50 },
    );
    await withTimer.close();

    expect(await gaStock()).toBe(40);
  });
});
