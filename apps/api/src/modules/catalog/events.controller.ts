import { Controller, Get, Header, Inject, Param, Res } from '@nestjs/common';
import { ApiDefaultResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { problemSchema } from '../../common/http/problem.schema.js';
import { ENV, type Env } from '../../config/env.js';
import {
  type EventAvailability,
  eventAvailabilitySchema,
  type EventDetail,
  eventDetailSchema,
  eventIdSchema,
  type EventList,
  eventListSchema,
} from './catalog.schemas.js';
import { CatalogService } from './catalog.service.js';

@ApiTags('Catalog')
@ApiDefaultResponse({ description: 'Problem document', standardSchema: problemSchema })
@Controller('events')
export class EventsController {
  constructor(
    private readonly catalog: CatalogService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List concerts' })
  @ApiOkResponse({ standardSchema: eventListSchema })
  async list(@Res({ passthrough: true }) response: Response): Promise<EventList> {
    const events = await this.catalog.listEvents();
    this.allowSharedCaching(response);
    return { events };
  }

  @Get(':eventId')
  @ApiOperation({ summary: 'Get a concert with its ticket tiers and prices' })
  @ApiOkResponse({ standardSchema: eventDetailSchema })
  async detail(
    @Param('eventId', { schema: eventIdSchema }) eventId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<EventDetail> {
    const event = await this.catalog.getEvent(eventId);
    this.allowSharedCaching(response);
    return event;
  }

  @Get(':eventId/availability')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Get the tickets remaining in each tier' })
  @ApiOkResponse({ standardSchema: eventAvailabilitySchema })
  availability(
    @Param('eventId', { schema: eventIdSchema }) eventId: string,
  ): Promise<EventAvailability> {
    return this.catalog.getAvailability(eventId);
  }

  /** Static catalog data may sit in a CDN or browser cache; set only on success so errors are not cached. */
  private allowSharedCaching(response: Response): void {
    response.setHeader('Cache-Control', `public, max-age=${this.env.CATALOG_CACHE_TTL_SECONDS}`);
  }
}
