import { Inject, Injectable } from '@nestjs/common';
import { and, eq, lt, sql } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../../infrastructure/database/database.types.js';
import { idempotencyKeys } from '../../infrastructure/database/schema.js';

export interface IdempotencyRecord {
  requestHash: string;
  bookingId: string | null;
}

@Injectable()
export class IdempotencyRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Tries to take the key for this transaction and reports whether it did.
   *
   * INSERT ... ON CONFLICT DO NOTHING on the primary key (user_id, key) does two
   * jobs. If another transaction has inserted the same key but not yet
   * committed, PostgreSQL makes this statement wait for it. Once that
   * transaction has committed, the insert does nothing and we return false.
   */
  async claim(tx: Transaction, userId: string, key: string, requestHash: string): Promise<boolean> {
    const inserted = await tx
      .insert(idempotencyKeys)
      .values({ userId, key, requestHash })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    return inserted.length === 1;
  }

  async find(tx: Transaction, userId: string, key: string): Promise<IdempotencyRecord | undefined> {
    const [record] = await tx
      .select({
        requestHash: idempotencyKeys.requestHash,
        bookingId: idempotencyKeys.bookingId,
      })
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)));
    return record;
  }

  async linkBooking(
    tx: Transaction,
    userId: string,
    key: string,
    bookingId: string,
  ): Promise<void> {
    await tx
      .update(idempotencyKeys)
      .set({ bookingId })
      .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)));
  }

  /** Keys only need to outlive the window in which a client may still retry. */
  async purgeOlderThan(hours: number): Promise<number> {
    const purged = await this.db
      .delete(idempotencyKeys)
      .where(lt(idempotencyKeys.createdAt, sql`now() - make_interval(hours => ${hours})`))
      .returning({ key: idempotencyKeys.key });
    return purged.length;
  }
}
