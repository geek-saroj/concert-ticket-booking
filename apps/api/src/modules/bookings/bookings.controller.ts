import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiDefaultResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser, MockUserGuard } from '../../common/http/current-user.js';
import { IdempotencyKey } from '../../common/http/idempotency-key.decorator.js';
import { problemSchema } from '../../common/http/problem.schema.js';
import {
  bookingIdSchema,
  bookingListSchema,
  bookingSchema,
  type PayRequest,
  payRequestSchema,
  type ReserveRequest,
  reserveRequestSchema,
} from './booking.schemas.js';
import { BookingPaymentService } from './booking-payment.service.js';
import { BookingService } from './booking.service.js';
import type { BookingView } from './booking.types.js';

const BOOKINGS_PATH = '/api/v1/bookings';

@ApiTags('Bookings')
@ApiHeader({ name: 'X-User-Id', required: true, description: 'Mock identity: any UUID' })
@ApiDefaultResponse({ description: 'Problem document', standardSchema: problemSchema })
@UseGuards(MockUserGuard)
@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly bookings: BookingService,
    private readonly payments: BookingPaymentService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Hold tickets for the caller until the hold expires or is paid' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique per booking attempt; resend the same key when retrying',
  })
  @ApiCreatedResponse({ description: 'Tickets held', standardSchema: bookingSchema })
  @ApiOkResponse({
    description: 'Retry of an earlier request: the booking it created',
    standardSchema: bookingSchema,
  })
  async reserve(
    @CurrentUser() userId: string,
    @IdempotencyKey() idempotencyKey: string,
    @Body({ schema: reserveRequestSchema }) body: ReserveRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<BookingView> {
    const { booking, replayed } = await this.bookings.reserve({ userId, idempotencyKey, ...body });
    if (replayed) {
      response.status(HttpStatus.OK).setHeader('Idempotency-Replayed', 'true');
    } else {
      response.setHeader('Location', `${BOOKINGS_PATH}/${booking.id}`);
    }
    return booking;
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "List the caller's bookings, newest first" })
  @ApiOkResponse({ standardSchema: bookingListSchema })
  async list(@CurrentUser() userId: string): Promise<{ bookings: BookingView[] }> {
    return { bookings: await this.bookings.listBookings(userId) };
  }

  @Get(':bookingId')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "Get one of the caller's bookings" })
  @ApiOkResponse({ standardSchema: bookingSchema })
  get(
    @CurrentUser() userId: string,
    @Param('bookingId', { schema: bookingIdSchema }) bookingId: string,
  ): Promise<BookingView> {
    return this.bookings.getBooking(userId, bookingId);
  }

  @Post(':bookingId/pay')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Pay for a held booking (simulated)',
    description:
      'Approved: the booking is confirmed. Declined: 402 and the tickets are released. ' +
      'Paying an already confirmed booking returns it unchanged.',
  })
  @ApiOkResponse({ description: 'Booking confirmed', standardSchema: bookingSchema })
  pay(
    @CurrentUser() userId: string,
    @Param('bookingId', { schema: bookingIdSchema }) bookingId: string,
    @Body({ schema: payRequestSchema }) body: PayRequest,
  ): Promise<BookingView> {
    return this.payments.pay({ userId, bookingId, paymentToken: body.paymentToken });
  }

  @Post(':bookingId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Release a hold and put its tickets back on sale' })
  @ApiOkResponse({ description: 'Booking cancelled', standardSchema: bookingSchema })
  cancel(
    @CurrentUser() userId: string,
    @Param('bookingId', { schema: bookingIdSchema }) bookingId: string,
  ): Promise<BookingView> {
    return this.bookings.cancel(userId, bookingId);
  }
}
