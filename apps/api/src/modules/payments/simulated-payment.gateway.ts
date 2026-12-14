import { Injectable, Logger } from '@nestjs/common';
import { type ChargeRequest, type ChargeResult, PaymentGateway } from './payment-gateway.js';

/** Test tokens, in the spirit of a payment provider's sandbox cards. */
export const PAYMENT_TOKENS = ['tok_approve', 'tok_decline', 'tok_timeout'] as const;

export type PaymentToken = (typeof PAYMENT_TOKENS)[number];

/** Simulates a payment provider: the token decides the outcome and no money moves. */
@Injectable()
export class SimulatedPaymentGateway extends PaymentGateway {
  private readonly logger = new Logger(SimulatedPaymentGateway.name);

  charge(request: ChargeRequest): Promise<ChargeResult> {
    switch (request.paymentToken as PaymentToken) {
      case 'tok_approve':
        // Derived from the idempotency key, so a repeated charge returns the same reference.
        return Promise.resolve({ status: 'approved', reference: `sim_${request.idempotencyKey}` });
      case 'tok_timeout':
        // A provider that never answers: the caller's deadline has to end the wait.
        return new Promise<ChargeResult>(() => undefined);
      case 'tok_decline':
      default:
        return Promise.resolve({ status: 'declined', reason: 'card_declined' });
    }
  }

  refund(reference: string): Promise<void> {
    this.logger.log({ reference }, 'Simulated refund');
    return Promise.resolve();
  }
}
