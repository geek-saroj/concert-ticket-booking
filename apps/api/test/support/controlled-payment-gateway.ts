import {
  type ChargeRequest,
  type ChargeResult,
  PaymentGateway,
} from '../../src/modules/payments/payment-gateway.js';

/**
 * A payment gateway the test drives by hand: a charge stays in flight until the
 * test settles it, which makes "something happened while the payment was being
 * processed" reproducible without sleeps.
 */
export class ControlledPaymentGateway extends PaymentGateway {
  readonly charges: ChargeRequest[] = [];
  readonly refunds: string[] = [];
  refundError: Error | undefined;

  private settle: (result: ChargeResult) => void = () => undefined;
  private fail: (error: Error) => void = () => undefined;
  private signalChargeStarted: () => void = () => undefined;
  private chargeStarted = this.nextChargeStarted();

  charge(request: ChargeRequest): Promise<ChargeResult> {
    this.charges.push(request);
    return new Promise<ChargeResult>((resolve, reject) => {
      this.settle = resolve;
      this.fail = reject;
      this.signalChargeStarted();
    });
  }

  refund(reference: string): Promise<void> {
    this.refunds.push(reference);
    return this.refundError ? Promise.reject(this.refundError) : Promise.resolve();
  }

  /** Resolves once the application has called `charge` and is waiting for the answer. */
  async whenChargeStarted(): Promise<void> {
    await this.chargeStarted;
    this.chargeStarted = this.nextChargeStarted();
  }

  approve(reference: string): void {
    this.settle({ status: 'approved', reference });
  }

  decline(reason: string): void {
    this.settle({ status: 'declined', reason });
  }

  breakDown(): void {
    this.fail(new Error('payment provider is down'));
  }

  private nextChargeStarted(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.signalChargeStarted = resolve;
    });
  }
}
