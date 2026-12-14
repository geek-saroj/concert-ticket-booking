import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { BookingHolds } from './booking-holds.js';
import { BookingPaymentService } from './booking-payment.service.js';
import { BookingRepository } from './booking.repository.js';
import { BookingService } from './booking.service.js';
import { BookingsController } from './bookings.controller.js';
import { HoldExpiryJob } from './hold-expiry.job.js';
import { IdempotencyRepository } from './idempotency.repository.js';

@Module({
  imports: [CatalogModule, PaymentsModule],
  controllers: [BookingsController],
  providers: [
    BookingRepository,
    IdempotencyRepository,
    BookingHolds,
    BookingService,
    BookingPaymentService,
    HoldExpiryJob,
  ],
})
export class BookingsModule {}
