import {
  Injectable,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service.js';

interface ZarinpalRequestResponse {
  data?: {
    code?: number;
    message?: string;
    authority?: string;
  };
  errors?: unknown;
}

interface ZarinpalVerifyResponse {
  data?: {
    code?: number;
    message?: string;
    ref_id?: number;
  };
  errors?: unknown;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  async requestPayment(userId: string, paymentId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        // Lock this payment row until the transaction finishes
        await tx.$queryRaw`
        SELECT "id"
        FROM "Payment"
        WHERE "id" = ${paymentId}::uuid
        FOR UPDATE
      `;

        // Fetch payment after acquiring the lock
        const payment = await tx.payment.findFirst({
          where: {
            id: paymentId,
            status: 'PENDING',
            subscription: {
              userId,
              status: 'PENDING',
            },
          },
          select: {
            id: true,
            amount: true,
            authority: true,
            subscription: {
              select: {
                plan: {
                  select: {
                    name: true,
                  },
                },
              },
            },
          },
        });

        if (!payment) {
          throw new NotFoundException('Payment not found');
        }

        const isSandbox =
          this.configService.get<string>('ZARINPAL_SANDBOX') === 'true';

        const merchantId = this.configService.getOrThrow<string>(
          'ZARINPAL_MERCHANT_ID',
        );

        const callbackUrl = this.configService.getOrThrow<string>(
          'ZARINPAL_CALLBACK_URL',
        );

        const baseUrl = isSandbox
          ? 'https://sandbox.zarinpal.com'
          : 'https://api.zarinpal.com';

        const paymentPageUrl = isSandbox
          ? 'https://sandbox.zarinpal.com/pg/StartPay/'
          : 'https://www.zarinpal.com/pg/StartPay/';

        // Reuse existing authority
        if (payment.authority) {
          return {
            paymentUrl: `${paymentPageUrl}${payment.authority}`,
          };
        }

        const amountInRial = payment.amount * 10;

        if (amountInRial < 1000) {
          throw new BadRequestException('Payment amount is too low');
        }

        const response = await fetch(`${baseUrl}/pg/v4/payment/request.json`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            merchant_id: merchantId,
            amount: amountInRial,
            callback_url: callbackUrl,
            description: `خرید ${payment.subscription.plan.name} از تولینو`,
          }),
        });

        const result = (await response.json()) as ZarinpalRequestResponse;

        const authority = result.data?.authority;

        if (!response.ok || result.data?.code !== 100 || !authority) {
          console.error('Zarinpal request failed:', result);

          throw new InternalServerErrorException(
            'Could not create payment request',
          );
        }

        // Save authority before releasing the lock
        await tx.payment.update({
          where: {
            id: payment.id,
          },
          data: {
            authority,
            gateway: 'ZARINPAL',
          },
        });

        return {
          paymentUrl: `${paymentPageUrl}${authority}`,
        };
      },
      {
        maxWait: 10000,
        timeout: 30000,
      },
    );
  }

  async verifyPayment(authority: string, status: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { authority },
      select: {
        id: true,
        amount: true,
        status: true,
        subscriptionId: true,
        subscription: {
          select: {
            status: true,
            plan: {
              select: {
                duration: true,
              },
            },
          },
        },
      },
    });

    if (!payment) {
      throw new NotFoundException('Payment not found');
    }

    //حتی اگر کاربر با یک Authority قدیمی به Callback برگرده، اشتراک منقضی‌شده فعال نمی‌شه
    if (payment.subscription.status === 'EXPIRED') {
      throw new BadRequestException(
        'Subscription has expired. Please create a new subscription.',
      );
    }

    // جلوگیری از پردازش دوباره پرداخت موفق
    if (payment.status === 'SUCCESS') {
      return { message: 'Payment already verified' };
    }

    //ادامه فرایند Verify
    if (payment.status !== 'PENDING') {
      throw new BadRequestException('Payment is not in a pending state');
    }

    // بررسی وضعیت برگشتی از درگاه
    if (status !== 'OK') {
      throw new BadRequestException('Payment was not successful');
    }

    const merchantId = this.configService.getOrThrow<string>(
      'ZARINPAL_MERCHANT_ID',
    );

    const isSandbox =
      this.configService.get<string>('ZARINPAL_SANDBOX') === 'true';

    const baseUrl = isSandbox
      ? 'https://sandbox.zarinpal.com'
      : 'https://api.zarinpal.com';

    const response = await fetch(`${baseUrl}/pg/v4/payment/verify.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        merchant_id: merchantId,
        amount: payment.amount * 10,
        authority,
      }),
    });

    const result = (await response.json()) as ZarinpalVerifyResponse;

    const code = result.data?.code;

    if (!response.ok || (code !== 100 && code !== 101)) {
      throw new BadRequestException('Payment verification failed');
    }

    const now = new Date();
    const endDate = new Date(
      now.getTime() + payment.subscription.plan.duration * 24 * 60 * 60 * 1000,
    );

    const transactionResult = await this.prisma.$transaction(async (tx) => {
      const updatedPayment = await tx.payment.updateMany({
        where: {
          id: payment.id,
          status: 'PENDING',
        },
        data: {
          status: 'SUCCESS',
          refId: result.data?.ref_id?.toString(),
          paidAt: now,
        },
      });

      // اگر درخواست دیگری زودتر پرداخت را پردازش کرده باشد
      if (updatedPayment.count === 0) {
        const currentPayment = await tx.payment.findUnique({
          where: { id: payment.id },
          select: { status: true },
        });

        if (currentPayment?.status === 'SUCCESS') {
          return 'ALREADY_VERIFIED';
        }

        throw new BadRequestException('Payment is no longer pending');
      }

      const updatedSubscription = await tx.subscription.updateMany({
        where: {
          id: payment.subscriptionId,
          status: 'PENDING',
        },
        data: {
          status: 'ACTIVE',
          startDate: now,
          endDate,
        },
      });

      if (updatedSubscription.count === 0) {
        throw new BadRequestException('Subscription is no longer pending');
      }

      return 'SUCCESS';
    });

    if (transactionResult === 'ALREADY_VERIFIED') {
      return { message: 'Payment already verified' };
    }

    return {
      message: 'Payment verified successfully',
      refId: result.data?.ref_id,
      startDate: now,
      endDate,
    };
  }
}
