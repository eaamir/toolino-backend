import { Controller, Post, Body, Req, UseGuards, Get } from '@nestjs/common';

import type { Request } from 'express';

import { SubscriptionsService } from './subscriptions.service.js';
import { CreateSubscriptionDto } from './dto/create-subscription.dto.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';

interface AuthenticatedRequest extends Request {
  user: {
    userId: string;
    email: string;
    role: string;
  };
}

@Controller('subscriptions')
@UseGuards(JwtAuthGuard)
export class SubscriptionsController {
  constructor(private readonly subscriptionsService: SubscriptionsService) {}

  @Post()
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreateSubscriptionDto) {
    return this.subscriptionsService.create(req.user.userId, dto);
  }

  @Get('me')
  findMySubscriptions(@Req() req: AuthenticatedRequest) {
    return this.subscriptionsService.findMySubscriptions(req.user.userId);
  }
}
