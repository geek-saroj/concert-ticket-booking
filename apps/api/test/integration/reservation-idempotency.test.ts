import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  bookings as bookingsTable,
  idempotencyKeys,
} from '../../src/infrastructure/database/schema.js';
import { BookingService } from '../../src/modules/bookings/booking.service.js';
import { requestFingerprint } from '../../src/modules/bookings/request-fingerprint.js';
import { ALICE, aMomentLater, BOB, errorCode, race, reserveCommand } from '../support/bookings.js';
import type { Fixture } from '../support/fixtures.js';
import { assertStockInvariant, availableStock } from '../support/invariants.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

describe('reservation idempotency', () => {
  let testApp: TestApp;
  let bookings: BookingService;
  let fixture: Fixture;

  beforeAll(async () => {
    testApp = await createTestApp();
    bookings = testApp.app.get(BookingService);
  });

  afterAll(async () => {
    await testApp.close();
  });

  beforeEach(async () => {
    fixture = await testApp.reset();
  });

  afterEach(async () => {
    await assertStockInvariant(testApp.db);
  });

  it('returns the original booking, and takes stock once, when a request is retried', async () => {
    const command = reserveCommand(fixture, { vip: 2 });

    const first = await bookings.reserve(command);
    const retry = await bookings.reserve(command);

    expect(first.replayed).toBe(false);
    expect(retry.replayed).toBe(true);
    expect(retry.booking).toEqual(aMomentLater(first.booking));
    expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(8);
    expect(await testApp.db.$count(bookingsTable)).toBe(1);
  });

  it('creates one booking when the same request arrives 20 times at once', async () => {
    const command = reserveCommand(fixture, { vip: 2 });

    const { won, lost } = await race(Array.from({ length: 20 }, () => bookings.reserve(command)));

    expect(lost).toEqual([]);
    expect(new Set(won.map(({ booking }) => booking.id)).size).toBe(1);
    expect(won.filter(({ replayed }) => !replayed)).toHaveLength(1);
    expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(8);
    expect(await testApp.db.$count(bookingsTable)).toBe(1);
  });

  it('treats the same items in a different order as the same request', async () => {
    const command = reserveCommand(fixture, { vip: 1, ga: 2 });
    const reordered = { ...command, items: [...command.items].reverse() };

    const first = await bookings.reserve(command);
    const retry = await bookings.reserve(reordered);

    expect(retry.replayed).toBe(true);
    expect(retry.booking.id).toBe(first.booking.id);
  });

  it('rejects a key that is reused for a different order', async () => {
    const command = reserveCommand(fixture, { vip: 2 });
    await bookings.reserve(command);

    const error = await bookings
      .reserve({ ...command, items: [{ tierId: fixture.tiers.vip.id, quantity: 3 }] })
      .catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(8);
  });

  it('keeps the keys of different users apart', async () => {
    const key = randomUUID();

    const alice = await bookings.reserve(
      reserveCommand(fixture, { vip: 1 }, { userId: ALICE, idempotencyKey: key }),
    );
    const bob = await bookings.reserve(
      reserveCommand(fixture, { vip: 1 }, { userId: BOB, idempotencyKey: key }),
    );

    expect(bob.replayed).toBe(false);
    expect(bob.booking.id).not.toBe(alice.booking.id);
    expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(8);
  });

  it('does not use up the key when the attempt fails', async () => {
    fixture = await testApp.reset({ vip: 0 });
    const command = reserveCommand(fixture, { vip: 1 });
    const failure = await bookings.reserve(command).catch((caught: unknown) => caught);
    expect(errorCode(failure)).toBe('INSUFFICIENT_INVENTORY');
    expect(await testApp.db.$count(idempotencyKeys)).toBe(0);

    fixture = await testApp.reset({ vip: 1 });
    const retry = await bookings.reserve(command);

    expect(retry.replayed).toBe(false);
    expect(retry.booking.status).toBe('PENDING');
  });

  it('replays the original booking even after the tier has sold out', async () => {
    fixture = await testApp.reset({ vip: 1 });
    const command = reserveCommand(fixture, { vip: 1 });
    const first = await bookings.reserve(command);
    const lateBuyer = await bookings
      .reserve(reserveCommand(fixture, { vip: 1 }))
      .catch((caught: unknown) => caught);
    expect(errorCode(lateBuyer)).toBe('INSUFFICIENT_INVENTORY');

    const retry = await bookings.reserve(command);

    expect(retry.replayed).toBe(true);
    expect(retry.booking.id).toBe(first.booking.id);
  });

  it('asks the client to retry, booking nothing, when a key exists without its booking', async () => {
    const command = reserveCommand(fixture, { vip: 1 });
    await testApp.db.insert(idempotencyKeys).values({
      userId: command.userId,
      key: command.idempotencyKey,
      requestHash: requestFingerprint(command.eventId, command.items),
    });

    const error = await bookings.reserve(command).catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('SERVICE_BUSY');
    expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(10);
  });
});
