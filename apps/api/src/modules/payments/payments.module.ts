import { Module } from '@nestjs/common';
import { PaymentGateway } from './payment-gateway.js';
import { SimulatedPaymentGateway } from './simulated-payment.gateway.js';

@Module({
  providers: [{ provide: PaymentGateway, useClass: SimulatedPaymentGateway }],
  exports: [PaymentGateway],
})
export class PaymentsModule {}
