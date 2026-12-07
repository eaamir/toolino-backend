import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../database/prisma.service.js';

@Injectable()
export class SubscriptionExpiryService {
  private readonly logger = new Logger(SubscriptionExpiryService.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron('0 * * * * *')
  async expirePendingSubscriptions() {
    const now = new Date();
    const expirationTime = new Date(now.getTime() - 30 * 60 * 1000);

    const result = await this.prisma.$transaction(async (tx) => {
      const expiredSubscriptions = await tx.subscription.updateMany({
        where: {
          status: 'PENDING',
          createdAt: {
            lte: expirationTime,
          },
        },
        data: {
          status: 'EXPIRED',
        },
      });

      const expiredPayments = await tx.payment.updateMany({
        where: {
          status: 'PENDING',
          subscription: {
            status: 'EXPIRED',
          },
        },
        data: {
          status: 'FAILED',
        },
      });

      return {
        subscriptions: expiredSubscriptions.count,
        payments: expiredPayments.count,
      };
    });

    if (result.subscriptions > 0 || result.payments > 0) {
      this.logger.log(
        `Expired ${result.subscriptions} subscriptions and ${result.payments} payments`,
      );
    }
  }
}
