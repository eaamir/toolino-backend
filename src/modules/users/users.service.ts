import {
  Injectable,
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { UpdateUserRoleDto } from './dto/update-user-role.dto.js';

import * as bcrypt from 'bcrypt';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getUsersCount() {
    const totalUsers = await this.prisma.user.count();

    return { totalUsers };
  }

  async register(dto: CreateUserDto) {
    const existingUser = await this.prisma.user.findUnique({
      where: {
        email: dto.email,
      },
    });

    if (existingUser) {
      throw new ConflictException('این ایمیل قبلاً ثبت شده است');
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
      },
      select: {
        id: true,
        email: true,
        createdAt: true,
      },
    });

    return {
      message: 'ثبت‌نام با موفقیت انجام شد',
      user,
    };
  }

  async updateUserRole(
    userId: string,
    dto: UpdateUserRoleDto,
    requesterId: string,
  ) {
    if (userId === requesterId) {
      throw new ForbiddenException(
        'امکان تغییر نقش حساب کاربری خودتان را ندارید.',
      );
    }

    const existingUser = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
      },
    });

    if (!existingUser) {
      throw new NotFoundException('کاربر موردنظر پیدا نشد.');
    }

    // جلوگیری از تنزل نقش آخرین ادمین
    if (existingUser.role === 'ADMIN' && dto.role === 'USER') {
      const adminCount = await this.prisma.user.count({
        where: {
          role: 'ADMIN',
        },
      });

      if (adminCount <= 1) {
        throw new ForbiddenException(
          'امکان تغییر نقش آخرین ادمین سیستم وجود ندارد.',
        );
      }
    }

    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: {
        role: dto.role,
        tokenVersion: {
          increment: 1,
        },
        refreshTokenHash: null,
      },
      select: {
        id: true,
        email: true,
        role: true,
        updatedAt: true,
      },
    });

    return {
      message: 'نقش کاربر با موفقیت تغییر کرد.',
      user: updatedUser,
    };
  }
}
