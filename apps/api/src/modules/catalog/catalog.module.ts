import { Module } from '@nestjs/common';
import { CatalogRepository } from './catalog.repository.js';
import { CatalogService } from './catalog.service.js';
import { EventsController } from './events.controller.js';
import { TicketInventory } from './ticket-inventory.js';

@Module({
  controllers: [EventsController],
  providers: [CatalogRepository, CatalogService, TicketInventory],
  exports: [CatalogService, TicketInventory],
})
export class CatalogModule {}
