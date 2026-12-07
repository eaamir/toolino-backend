import {
  Controller,
  Post,
  Get,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';

import { PaymentsService } from './payments.service.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';

interface AuthenticatedRequest extends Request {
  user: {
    userId: string;
    email: string;
    role: string;
  };
}

@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly configService: ConfigService,
  ) {}

  @Get('zarinpal/callback')
  async zarinpalCallback(
    @Query('Authority') authority: string,
    @Query('Status') status: string,
    @Res() response: Response,
  ) {
    const frontendUrl = this.configService
      .getOrThrow<string>('FRONTEND_URL')
      .replace(/\/+$/, '');

    try {
      const result = await this.paymentsService.verifyPayment(
        authority,
        status,
      );

      const isAlreadyVerified = result?.message === 'Payment already verified';

      return response.redirect(
        302,
        `${frontendUrl}/payment/result?status=${
          isAlreadyVerified ? 'already-paid' : 'success'
        }`,
      );
    } catch (error) {
      console.error('Payment verification failed:', error);

      return response.redirect(
        302,
        `${frontendUrl}/payment/result?status=failed`,
      );
    }
  }

  @UseGuards(JwtAuthGuard)
  @Post(':paymentId/request')
  requestPayment(
    @Req() req: AuthenticatedRequest,
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.requestPayment(req.user.userId, paymentId);
  }
}
