import { Module } from '@nestjs/common';

import { SubscriptionsService } from './subscriptions.service.js';
import { SubscriptionsController } from './subscriptions.controller.js';
import { SubscriptionExpiryService } from './subscription-expiry.service.js';

@Module({
  providers: [SubscriptionsService, SubscriptionExpiryService],
  controllers: [SubscriptionsController],
})
export class SubscriptionsModule {}
