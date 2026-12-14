export interface ChargeRequest {
  /**
   * Identifies the charge to the provider. Sending the same key again must
   * return the original result instead of charging twice.
   */
  idempotencyKey: string;
  amountCents: number;
  currency: 'USD';
  paymentToken: string;
}

export type ChargeResult =
  { status: 'approved'; reference: string } | { status: 'declined'; reason: string };

/**
 * The payment provider, as the application sees it. A decline is a normal
 * result; an outage or a timeout is an error. The assignment asks for a
 * simulation, so the only implementation is `SimulatedPaymentGateway`.
 */
export abstract class PaymentGateway {
  abstract charge(request: ChargeRequest): Promise<ChargeResult>;

  abstract refund(reference: string): Promise<void>;
}
