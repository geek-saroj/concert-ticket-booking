import { z } from 'zod';
import { uuidSchema } from '../../common/http/uuid.schema.js';
import { PAYMENT_TOKENS } from '../payments/simulated-payment.gateway.js';

const MAX_LINES_PER_BOOKING = 10;

const lineSchema = z.strictObject({
  tierId: uuidSchema,
  quantity: z.int().positive(),
});

function namesEachTierOnce(lines: { tierId: string }[]): boolean {
  return new Set(lines.map((line) => line.tierId)).size === lines.length;
}

/** Unknown fields are rejected, so a client typo never passes silently. */
export const reserveRequestSchema = z.strictObject({
  eventId: uuidSchema,
  items: z
    .array(lineSchema)
    .min(1)
    .max(MAX_LINES_PER_BOOKING)
    .refine(namesEachTierOnce, { error: 'Each tier may appear only once.' }),
});

export type ReserveRequest = z.infer<typeof reserveRequestSchema>;

export const payRequestSchema = z.strictObject({
  paymentToken: z
    .enum(PAYMENT_TOKENS)
    .describe('Simulated outcome: approve, decline or provider timeout'),
});

export type PayRequest = z.infer<typeof payRequestSchema>;

export const bookingIdSchema = uuidSchema;

export const bookingSchema = z.object({
  id: z.uuid(),
  eventId: z.uuid(),
  status: z.enum(['PENDING', 'CONFIRMED', 'PAYMENT_FAILED', 'CANCELLED', 'EXPIRED']),
  items: z.array(
    z.object({
      tierId: z.uuid(),
      tierName: z.string(),
      quantity: z.int().positive(),
      unitPriceCents: z.int().positive(),
    }),
  ),
  totalCents: z.int().positive(),
  currency: z.literal('USD'),
  expiresAt: z.iso.datetime().describe('When the hold lapses unless the booking is paid'),
  holdRemainingMs: z
    .int()
    .nonnegative()
    .describe(
      'Milliseconds until the hold lapses, measured on the server clock; 0 unless PENDING. ' +
        'Count down from this rather than comparing expiresAt with the local clock.',
    ),
  createdAt: z.iso.datetime(),
  confirmedAt: z.iso.datetime().nullable(),
  paymentReference: z.string().nullable(),
  failureReason: z.string().nullable(),
});

export const bookingListSchema = z.object({
  bookings: z.array(bookingSchema),
});
