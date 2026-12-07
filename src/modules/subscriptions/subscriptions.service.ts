import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service.js';
import { CreateSubscriptionDto } from './dto/create-subscription.dto.js';

@Injectable()
export class SubscriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, dto: CreateSubscriptionDto) {
    return this.prisma.$transaction(async (tx) => {
      // Lock user row to prevent concurrent subscription creation
      await tx.$queryRaw`
      SELECT "id"
      FROM "User"
      WHERE "id" = ${userId}::uuid
      FOR UPDATE
    `;

      const now = new Date();
      const pendingTimeout = new Date(now.getTime() - 30 * 60 * 1000);

      // Expire all old pending subscriptions, including those with authority
      const expiredSubscriptions = await tx.subscription.updateMany({
        where: {
          userId,
          status: 'PENDING',
          createdAt: {
            lte: pendingTimeout,
          },
        },
        data: {
          status: 'EXPIRED',
        },
      });

      // Mark their pending payments as failed
      await tx.payment.updateMany({
        where: {
          status: 'PENDING',
          subscription: {
            is: {
              userId,
              status: 'EXPIRED',
              createdAt: {
                lte: pendingTimeout,
              },
            },
          },
        },
        data: {
          status: 'FAILED',
        },
      });

      // Check existing pending subscription
      const pendingSubscription = await tx.subscription.findFirst({
        where: {
          userId,
          status: 'PENDING',
        },
      });

      if (pendingSubscription) {
        throw new BadRequestException(
          'You already have a pending subscription',
        );
      }

      // Find active plan
      const plan = await tx.plan.findFirst({
        where: {
          id: dto.planId,
          isActive: true,
        },
      });

      if (!plan) {
        throw new NotFoundException('Plan not found or inactive');
      }

      // Check active subscription
      const activeSubscription = await tx.subscription.findFirst({
        where: {
          userId,
          status: 'ACTIVE',
          endDate: {
            gt: now,
          },
        },
      });

      if (activeSubscription) {
        throw new BadRequestException(
          'You already have an active subscription',
        );
      }

      // Create subscription and payment atomically
      return tx.subscription.create({
        data: {
          userId,
          planId: plan.id,
          status: 'PENDING',
          payments: {
            create: {
              amount: plan.price,
              status: 'PENDING',
            },
          },
        },
        select: {
          id: true,
          status: true,
          startDate: true,
          endDate: true,
          plan: {
            select: {
              id: true,
              name: true,
              price: true,
              duration: true,
            },
          },
          payments: {
            select: {
              id: true,
              amount: true,
              status: true,
              createdAt: true,
            },
          },
          createdAt: true,
        },
      });
    });
  }

  async findMySubscriptions(userId: string) {
    return this.prisma.subscription.findMany({
      where: {
        userId,
      },
      select: {
        id: true,
        status: true,
        startDate: true,
        endDate: true,
        createdAt: true,
        plan: {
          select: {
            id: true,
            name: true,
            description: true,
            price: true,
            duration: true,
          },
        },
        payments: {
          select: {
            id: true,
            amount: true,
            status: true,
            refId: true,
            paidAt: true,
            gateway: true,
            createdAt: true,
          },
          orderBy: {
            createdAt: 'desc',
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }
}
