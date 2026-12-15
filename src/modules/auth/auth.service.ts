import { Injectable, UnauthorizedException } from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

import { PrismaService } from '../../database/prisma.service.js';
import { LoginDto } from './dto/login.dto.js';

import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcrypt';

import { createHash } from 'node:crypto';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  private hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('کاربر پیدا نشد');
    }

    return { user };
  }

  private async generateTokens(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        tokenVersion: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('کاربر پیدا نشد');
    }

    const payload = {
      sub: userId,
      tokenVersion: user.tokenVersion,
    };

    const accessToken = await this.jwtService.signAsync({
      ...payload,
      jti: randomUUID(),
    });

    const refreshToken = await this.jwtService.signAsync(
      {
        ...payload,
        jti: randomUUID(),
      },
      {
        secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
        expiresIn: '7d',
      },
    );

    return {
      accessToken,
      refreshToken,
    };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (!user) {
      throw new UnauthorizedException('ایمیل یا رمز عبور اشتباه است');
    }

    const isPasswordValid = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException('ایمیل یا رمز عبور اشتباه است');
    }

    const tokens = await this.generateTokens(user.id);

    const refreshTokenHash = this.hashRefreshToken(tokens.refreshToken);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { refreshTokenHash },
    });

    return {
      message: 'ورود با موفقیت انجام شد',
      ...tokens,
      tokenType: 'Bearer',
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    };
  }

  async refresh(refreshToken: string) {
    let payload: { sub: string; jti: string; tokenVersion: number };

    try {
      payload = await this.jwtService.verifyAsync(refreshToken, {
        secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Refresh Token نامعتبر یا منقضی شده است');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });

    if (!user || !user.refreshTokenHash) {
      throw new UnauthorizedException('نشست معتبر نیست');
    }

    // بررسی نسخه توکن
    if (user.tokenVersion !== payload.tokenVersion) {
      throw new UnauthorizedException('نشست شما معتبر نیست');
    }

    // بررسی Refresh Token
    const incomingTokenHash = this.hashRefreshToken(refreshToken);

    if (incomingTokenHash !== user.refreshTokenHash) {
      throw new UnauthorizedException('Refresh Token معتبر نیست');
    }

    // تولید توکن‌های جدید با نسخه جدید
    const newTokenVersion = user.tokenVersion + 1;

    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      tokenVersion: newTokenVersion,
      jti: randomUUID(),
    });

    const newRefreshToken = await this.jwtService.signAsync(
      {
        sub: user.id,
        tokenVersion: newTokenVersion,
        jti: randomUUID(),
      },
      {
        secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
        expiresIn: '7d',
      },
    );

    const newRefreshTokenHash = this.hashRefreshToken(newRefreshToken);

    // جایگزینی شرطی توکن و افزایش نسخه
    const result = await this.prisma.user.updateMany({
      where: {
        id: user.id,
        tokenVersion: user.tokenVersion,
        refreshTokenHash: user.refreshTokenHash,
      },
      data: {
        tokenVersion: {
          increment: 1,
        },
        refreshTokenHash: newRefreshTokenHash,
      },
    });

    if (result.count !== 1) {
      throw new UnauthorizedException('Refresh Token قبلاً استفاده شده است');
    }

    return {
      message: 'توکن با موفقیت تمدید شد',
      accessToken,
      refreshToken: newRefreshToken,
      tokenType: 'Bearer',
    };
  }

  async logout(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        refreshTokenHash: null,
        tokenVersion: {
          increment: 1,
        },
      },
    });

    return {
      message: 'با موفقیت از حساب کاربری خارج شدید',
    };
  }
}
